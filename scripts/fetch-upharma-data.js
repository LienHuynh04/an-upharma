const fs = require('fs');
const path = require('path');
const { initializeApp, cert } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');

let db = null;
if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
  try {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
    const app = initializeApp({
      credential: cert(serviceAccount),
      databaseURL: process.env.FIREBASE_DATABASE_URL || `https://${serviceAccount.project_id}-default-rtdb.firebaseio.com`
    });
    db = getDatabase(app);
    console.log("Firebase Admin initialized (Kết nối Firebase thành công)");
  } catch (err) {
    console.error("Firebase init error (Kết nối Firebase thất bại):", err.message);
  }
} else {
  console.log("Không tìm thấy cấu hình FIREBASE_SERVICE_ACCOUNT_KEY (Bỏ qua kết nối Firebase)");
}

const UPHARMA_API_BASE_URL = process.env.UPHARMA_API_BASE_URL || "https://icpc1hn.work/NHATHUOC";
const UPHARMA_USERNAME = process.env.UPHARMA_USERNAME;
const UPHARMA_PASSWORD = process.env.UPHARMA_PASSWORD;

/**
 * Cấu hình ẩn/hiện nhà thuốc do user đặt trong trang Cài đặt của app,
 * lưu tại Firebase RTDB `hidden_products/shop_visibility`
 * (nằm dưới hidden_products vì RTDB rules chỉ mở ghi công khai ở đó —
 * node settings/... bị từ chối HTTP 401 phía app):
 *   { "hiddenShopCodes": ["SHOP0123"], "updatedAt": "...", "updatedBy": "841" }
 *
 * Cronjob chỉ gọi API lấy dữ liệu cho các shop ĐANG HIỆN.
 *
 * Không còn cơ chế loại cứng theo env (UPHARMA_EXCLUDED_SHOPS đã gỡ): hai
 * kho SHOP0040/SHOP0162 cũng do cấu hình này quản lý như mọi shop khác.
 * Để hành vi không đổi đột ngột, khi CHƯA có cấu hình nào được lưu (hoặc
 * đọc cấu hình lỗi) thì áp dụng DEFAULT_HIDDEN_SHOP_CODES — hai kho vẫn
 * không đồng bộ như trước, các shop còn lại đồng bộ bình thường. Ngay khi
 * user lưu cấu hình lần đầu, tài liệu trên Firebase là nguồn sự thật duy
 * nhất (user bật kho lên thì cron đồng bộ kho từ lần chạy kế tiếp).
 */
const SHOP_VISIBILITY_PATH = "hidden_products/shop_visibility";
const DEFAULT_HIDDEN_SHOP_CODES = new Set(["SHOP0040", "SHOP0162"]);

/** Chuẩn hoá tài liệu shop_visibility thô thành Set mã shop bị ẩn. */
function parseHiddenShopCodes(doc) {
  const codes = new Set();
  if (!doc || typeof doc !== "object") return codes;

  const collect = (value) => {
    if (typeof value === "string" && value.trim()) codes.add(value.trim());
  };

  if (Array.isArray(doc.hiddenShopCodes)) {
    doc.hiddenShopCodes.forEach(collect);
  } else if (doc.hiddenShopCodes && typeof doc.hiddenShopCodes === "object") {
    // RTDB đôi khi trả mảng thành object có key số.
    Object.values(doc.hiddenShopCodes).forEach(collect);
  }
  if (doc.hiddenShops && typeof doc.hiddenShops === "object") {
    for (const [code, flag] of Object.entries(doc.hiddenShops)) {
      if (flag === true) collect(code);
    }
  }
  return codes;
}

/**
 * Đọc danh sách shop bị ẩn từ Firebase.
 * @returns {{ hidden: Set<string>, source: "firebase"|"default"|"fallback" }}
 * - Có tài liệu cấu hình: dùng đúng danh sách trong tài liệu (kể cả rỗng).
 * - Chưa có tài liệu / không có db / đọc lỗi: dùng DEFAULT_HIDDEN_SHOP_CODES
 *   (chỉ ẩn hai kho) để hành vi giữ nguyên như trước khi có tính năng này.
 */
async function loadHiddenShopCodes(database) {
  if (!database) {
    console.log("[shop-visibility] Không có kết nối Firebase Admin — áp dụng ẩn mặc định (hai kho).");
    return { hidden: new Set(DEFAULT_HIDDEN_SHOP_CODES), source: "fallback" };
  }
  try {
    const snapshot = await database.ref(SHOP_VISIBILITY_PATH).once("value");
    const doc = snapshot.val();
    if (doc === null || doc === undefined) {
      console.log("[shop-visibility] Chưa có cấu hình ẩn/hiện trên Firebase — áp dụng ẩn mặc định (hai kho SHOP0040, SHOP0162).");
      return { hidden: new Set(DEFAULT_HIDDEN_SHOP_CODES), source: "default" };
    }
    const hidden = parseHiddenShopCodes(doc);
    console.log(
      hidden.size > 0
        ? `[shop-visibility] Đang ẩn ${hidden.size} shop theo cấu hình trang Cài đặt: ${[...hidden].join(", ")}`
        : "[shop-visibility] Không có shop nào bị ẩn trong cấu hình trang Cài đặt."
    );
    return { hidden, source: "firebase" };
  } catch (err) {
    console.warn("[shop-visibility] Không đọc được cấu hình ẩn/hiện shop — áp dụng ẩn mặc định (hai kho):", err.message);
    return { hidden: new Set(DEFAULT_HIDDEN_SHOP_CODES), source: "fallback" };
  }
}

/**
 * Quyết định danh sách shop sẽ đồng bộ: toàn bộ shop trừ các shop đang ẩn.
 * Guard fail-open: nếu áp cấu hình ẩn mà không còn shop nào (trong khi danh
 * sách gốc vẫn có shop) thì BỎ QUA cấu hình ẩn để cron không chết đứng.
 */
function resolveShopsToSync(allShops, hiddenCodes) {
  const shops = allShops || [];
  const visible = shops.filter((shop) => !hiddenCodes.has(shop.ShopCode));
  if (shops.length > 0 && visible.length === 0) {
    console.error(
      "[shop-visibility] Cấu hình ẩn làm mất toàn bộ shop — bỏ qua cấu hình ẩn lần chạy này (fail-open)."
    );
    return shops;
  }
  return visible;
}

const DATA_DIR = path.join(__dirname, '..', 'src', 'assets', 'data');
/**
 * Chuẩn hóa key cho Firebase RTDB (dùng chung logic với src/app/firebase-key.utils.ts).
 * RTDB cấm các ký tự `. $ # [ ] /` trong key.
 */
function sanitizeFirebaseKey(key) {
  return String(key ?? "").trim().replace(/[.$#[\]/]/g, "_");
}

const REQUEST_TIMEOUT_MS = Number(process.env.UPHARMA_REQUEST_TIMEOUT_MS || 120000);
// RETRY (2026-10-17): GitHub runners intermittently fail to reach icpc1hn.work
// (ConnectTimeoutError). Retry transient network errors with backoff instead of dying.
const RETRY_ATTEMPTS = Math.max(1, Number(process.env.UPHARMA_RETRY_ATTEMPTS || 4));
const RETRY_BASE_DELAY_MS = Number(process.env.UPHARMA_RETRY_BASE_DELAY_MS || 8000);
const SHOP_CONCURRENCY = Math.max(1, Number(process.env.UPHARMA_SHOP_CONCURRENCY || 3));
const HEARTBEAT_MS = Number(process.env.UPHARMA_HEARTBEAT_MS || 30000);

const heartbeatStartedAt = Date.now();
const heartbeatTimer = setInterval(() => {
  const elapsed = Math.round((Date.now() - heartbeatStartedAt) / 1000);
  console.log(`[heartbeat] fetch-upharma-data vẫn đang chạy... ${elapsed}s`);
}, HEARTBEAT_MS);
heartbeatTimer.unref?.();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** True for transient network errors worth retrying (timeout, reset, DNS, TLS). */
function isRetryableNetworkError(error) {
  const msg = String((error && error.message) || error || "").toLowerCase();
  const code = String((error && (error.code || (error.cause && error.cause.code))) || "").toUpperCase();
  return (
    msg.includes("fetch failed") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("network") ||
    msg.includes("econnreset") ||
    msg.includes("socket hang up") ||
    code.includes("UND_ERR") ||
    code.includes("ECONNRESET") ||
    code.includes("ETIMEDOUT") ||
    code.includes("ENOTFOUND") ||
    code.includes("EAI_AGAIN") ||
    code.includes("ECONNREFUSED")
  );
}

async function requestUpharma(pathname, payload) {
  let lastError = null;
  for (let attempt = 1; attempt <= RETRY_ATTEMPTS; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(new Error(`Timeout sau ${REQUEST_TIMEOUT_MS}ms`)), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${UPHARMA_API_BASE_URL}${pathname}`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Origin: "https://upharma.com.vn",
          Referer: "https://upharma.com.vn/",
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const text = await response.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
      if (!response.ok) {
        // Retry server errors (5xx); client errors (4xx = auth/bad request) fail fast.
        if (response.status >= 500 && attempt < RETRY_ATTEMPTS) {
          console.warn(`[retry] ${pathname} HTTP ${response.status} (lần ${attempt}/${RETRY_ATTEMPTS}), thử lại...`);
        } else {
          throw new Error(`UPHARMA ${pathname} trả về HTTP ${response.status}`);
        }
      } else {
        return data;
      }
    } catch (error) {
      clearTimeout(timeoutId);
      lastError = error;
      const retryable = isRetryableNetworkError(error);
      if (attempt >= RETRY_ATTEMPTS || !retryable) {
        throw error;
      }
      console.warn(`[retry] ${pathname} lỗi mạng (lần ${attempt}/${RETRY_ATTEMPTS}): ${error.message}`);
    }

    // Backoff before next attempt (only when we will retry)
    if (attempt < RETRY_ATTEMPTS) {
      const delay = RETRY_BASE_DELAY_MS * attempt + Math.random() * 2000;
      console.warn(`[retry] ${pathname} chờ ${Math.round(delay / 1000)}s trước lần thử ${attempt + 1}...`);
      await sleep(delay);
    }
  }
  throw lastError || new Error(`UPHARMA ${pathname} thất bại sau ${RETRY_ATTEMPTS} lần thử`);
}

/**
 * Reads the rows currently stored for one shop resource, so a failed or
 * empty fetch can fall back to best-known data instead of overwriting it.
 * Returns null when there is no usable previous array.
 */
async function readPreviousResourceData(db, shopCode, resourceName) {
  try {
    const snap = await db.ref(`shops/${shopCode}/upharma_data/${resourceName}`).once('value');
    const val = snap.val();
    if (val && Array.isArray(val.data)) {
      return val.data;
    }
  } catch (err) {
    console.warn(`[sync-safety] Không đọc được dữ liệu cũ của ${resourceName}/${shopCode}:`, err.message || err);
  }
  return null;
}

function extractArray(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  const preferredKeys = ["SalesSpeedLst", "Data", "data", "DataLst", "ListData", "InventoryLst", "InventoryList", "Table", "Rows", "ProductLst", "ReportSalesLst"];
  for (const key of preferredKeys) {
    if (Array.isArray(data[key])) return data[key];
  }
  const queue = Object.values(data).filter((value) => value && typeof value === "object");
  while (queue.length > 0) {
    const value = queue.shift();
    if (Array.isArray(value)) return value;
    queue.push(...Object.values(value).filter((item) => item && typeof item === "object"));
  }
  return [];
}

function formatDateTime(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`;
}

function formatDateOnly(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getVietnamTimeComponents(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month) - 1, // 0-indexed
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function getSalesSpeedWindow(now = new Date()) {
  const vn = getVietnamTimeComponents(now);
  const pad = (n) => String(n).padStart(2, "0");

  let startMonth = vn.month - 3;
  let startYear = vn.year;
  if (startMonth < 0) {
    startMonth += 12;
    startYear -= 1;
  }
  
  return {
    start: `${startYear}-${pad(startMonth + 1)}-01`,
    end: `${vn.year}-${pad(vn.month + 1)}-${pad(vn.day)}`,
  };
}

function getOneMonthWindow(now = new Date()) {
  const vn = getVietnamTimeComponents(now);
  const pad = (n) => String(n).padStart(2, "0");

  let startMonth = vn.month - 1;
  let startYear = vn.year;
  if (startMonth < 0) {
    startMonth += 12;
    startYear -= 1;
  }

  const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
  let startDay = vn.day;
  const maxDays = daysInMonth(startYear, startMonth);
  if (startDay > maxDays) {
    startDay = maxDays;
  }

  const timeStr = `${pad(vn.hour)}:${pad(vn.minute)}:${pad(vn.second)}`;

  return {
    start: `${startYear}-${pad(startMonth + 1)}-${pad(startDay)} ${timeStr}`,
    end: `${vn.year}-${pad(vn.month + 1)}-${pad(vn.day)} ${timeStr}`,
  };
}

function getTwoCompletedMonthsWindow(now = new Date()) {
  const vn = getVietnamTimeComponents(now);
  const pad = (n) => String(n).padStart(2, "0");

  let startMonth = vn.month - 2;
  let startYear = vn.year;
  if (startMonth < 0) {
    startMonth += 12;
    startYear -= 1;
  }

  let endMonth = vn.month - 1;
  let endYear = vn.year;
  if (endMonth < 0) {
    endMonth += 12;
    endYear -= 1;
  }
  const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
  const endDay = daysInMonth(endYear, endMonth);

  return {
    start: `${startYear}-${pad(startMonth + 1)}-01 00:00:00`,
    end: `${endYear}-${pad(endMonth + 1)}-${pad(endDay)} 23:59:59`,
  };
}

function getResourceConfig(resourceName, now = new Date()) {
  const currentTime = formatDateTime(now);
  const today = currentTime.slice(0, 10);

  const configs = {
    inventory: {
      pathname: "/LocalStore/GetInventoryByShopID",
      payload: () => ({ ProductID: "", LotCode: "", StoreType: "" }),
    },
    invoices: {
      pathname: "/InvoiceOnline/GetInvoiceOrderOnByTime",
      payload: () => ({ TimeStart: `${today} 06:00:00`, TimeEnd: `${today} 23:59:00` }),
    },
    messages: {
      pathname: "/NTMessage/GetMessageByTime",
      payload: () => ({ TimeStart: `${today} 00:00:00`, TimeEnd: currentTime }),
    },
    employees: {
      pathname: "/Employee/GetEmployeeOfShop",
      payload: () => ({}),
    },
    orders: {
      pathname: "/SalesInvoice/GetOrderHeaderByShop",
      payload: () => ({
        TimeStart: `${today} 06:00:00`,
        TimeEnd: currentTime,
        PageNumber: 1,
        NumberRow: 0,
      }),
    },
    sales_speed: {
      pathname: "/SalesInvoice/GetReportSalesSpeed",
      payload: () => ({
        TimeStart: `${getSalesSpeedWindow(now).start} 00:00:00`,
        TimeEnd: `${getSalesSpeedWindow(now).end} 23:59:59`,
        ProductID: "",
        GetType: "month",
        ViewCity: 0,
      }),
    },
    statistics_shop: {
      pathname: "/CancelProduct/GetStatisticsShop",
      payload: () => ({
        TimeStart: getTwoCompletedMonthsWindow(now).start,
        TimeEnd: getTwoCompletedMonthsWindow(now).end,
      }),
    },
    customer_new: {
      pathname: "/Buyer/GetCustomerNewLst",
      payload: () => {
        const vn = getVietnamTimeComponents(now);
        return {
          Month: vn.month + 1,
          Year: vn.year,
        };
      },
    },
    dashboard_statistics: {
      pathname: "/CancelProduct/GetStatisticsShop",
      payload: () => ({
        TimeStart: getOneMonthWindow(now).start,
        TimeEnd: getOneMonthWindow(now).end,
      }),
    },
    dashboard_customers: {
      pathname: "/Buyer/GetCustomerNewLst",
      payload: () => {
        const vn = getVietnamTimeComponents(now);
        return {
          Month: vn.month + 1,
          Year: vn.year,
        };
      },
    },
    transfer_process: {
      pathname: "/TransferOrder/GetTransferOrderProcess",
      payload: () => ({}),
    },
    product_off: {
      pathname: "/ProductOff/GetProductOff",
      payload: () => ({}),
    },
    product_follower: {
      pathname: "/Product/GetItemLstWithFollower",
      payload: () => ({
        ProductType: "",
        Search: "",
        NumberRow: 0,
        PageNumber: 0,
      }),
    },
    sales_report: {
      pathname: "/SalesInvoice/GetReportSalesByShop",
      payload: () => {
        const vnNow = getVietnamTimeComponents(now);
        const firstDayOfMonth = `${vnNow.year}-${String(vnNow.month + 1).padStart(2, "0")}-01`;
        return {
          TimeStart: `${firstDayOfMonth} 00:00:00`,
          TimeEnd: currentTime,
        };
      },
    },
    key_products: {
      pathname: "/SalesInvoice/GetReportSalesByShop",
      payload: () => {
        const vn = getVietnamTimeComponents(now);
        let lastMonth = vn.month - 1;
        let lastYear = vn.year;
        if (lastMonth < 0) {
          lastMonth += 12;
          lastYear -= 1;
        }
        const pad = (n) => String(n).padStart(2, "0");
        const lastDay = new Date(lastYear, lastMonth + 1, 0).getDate();
        const timeStart = `${lastYear}-${pad(lastMonth + 1)}-01 00:00:00`;
        const timeEnd = `${lastYear}-${pad(lastMonth + 1)}-${pad(lastDay)} 23:59:59`;
        return {
          TimeStart: timeStart,
          TimeEnd: timeEnd,
          Search: "",
          PageNumber: 1,
          NumberRow: 100000,
        };
      },
    },
  };
  return configs[resourceName];
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let index = 0;

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const currentIndex = index;
      index += 1;
      if (currentIndex >= items.length) {
        break;
      }

      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  });

  await Promise.all(workers);
  return results;
}

function sanitizePIIDeep(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map(sanitizePIIDeep);
  }
  if (typeof value === "object") {
    const copy = {};
    for (const [k, v] of Object.entries(value)) {
      const lowerKey = k.toLowerCase();
      if (typeof v === "string") {
        if (lowerKey.includes("phone") || lowerKey.includes("mobile") || lowerKey === "sdt" || lowerKey === "tel") {
          copy[k] = v.trim().replace(/^(\+?\d{2,4})\d+(\d{3})$/, "$1***$2");
        } else if (lowerKey.includes("email") || lowerKey === "mail") {
          copy[k] = v.split(';').map(email => email.trim().replace(/^([^@]{2})[^@]+(@.+)$/, "$1***$2")).join(';');
        } else if (lowerKey.includes("customername") || lowerKey.includes("buyername") || lowerKey.includes("fullname") || lowerKey.includes("employeename") || lowerKey.includes("tenkhachhang")) {
          const name = v.trim();
          if (name.length > 2) {
            copy[k] = name[0] + "***" + name[name.length - 1];
          } else {
            copy[k] = "***";
          }
        } else if (lowerKey.includes("address") || lowerKey.includes("diachi")) {
          copy[k] = "Anonymized Address";
        } else {
          copy[k] = sanitizePIIDeep(v);
        }
      } else {
        copy[k] = sanitizePIIDeep(v);
      }
    }
    return copy;
  }
  return value;
}

// ── VOLUME SALES ARCHIVE START ──
// Monthly archive of the sales-volume page (Hang san luong): every sync run
// snapshots the CURRENT month's pre-aggregated sales into
// hidden_products/volume_sales_archive/{YYYY-MM} and backfills any of the 3
// most recent CLOSED months whose archive is not final yet, fetching that
// month's full range from the sales API. A closed month is written once with
// complete=true and never touched again, so past months survive the monthly
// rollover of the sales_report nodes. The quota config is snapshotted into
// each archive node so historical percentages keep using that month's quotas.
// Aggregation mirrors the page exactly (same field fallbacks and unit
// bucketing as buildVolumeSalesAgg on the Thao sync script):
// agg[code][shop] = { units: { unit: qty }, amount, employees: { name: { units, amount } } }.
function volumeAggPickField(row, keys) {
  for (const key of keys) {
    const value = row ? row[key] : undefined;
    if (value !== undefined && value !== null && value !== "") {
      return value;
    }
  }
  return undefined;
}

function volumeAggParseNumber(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (value === null || value === undefined) {
    return 0;
  }
  const text = String(value).trim();
  if (!text) {
    return 0;
  }
  const normalized = text
    .replace(/\s+/g, "")
    .replace(/\.(?=\d{3}(\D|$))/g, "")
    .replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function buildVolumeSalesAgg(shopRowsList, monthKey, updatedAt) {
  const agg = {};
  const names = {};
  let totalRows = 0;
  for (const entry of shopRowsList) {
    const shopCode = entry ? entry.shopCode : "";
    const rows = entry ? entry.rows : null;
    if (!shopCode || !Array.isArray(rows)) {
      continue;
    }
    for (const row of rows) {
      if (!row || typeof row !== "object") {
        continue;
      }
      const code = String(
        volumeAggPickField(row, ["ProductID", "ProductCode", "Product_ID", "MaSP", "ItemCode", "Code"]) ?? "",
      )
        .trim()
        .toUpperCase();
      if (!code) {
        continue;
      }
      totalRows++;
      const name = String(volumeAggPickField(row, ["ProductName", "Product_Name", "TenSP", "Name"]) || "").trim();
      if (name && !names[code]) {
        names[code] = name;
      }
      const qty = volumeAggParseNumber(volumeAggPickField(row, ["Quantity", "Qty", "SL", "SoLuong", "AmountQty"]) || 0);
      const unitLabel = String(volumeAggPickField(row, ["UnitOfMeasure", "Unit", "DonViTinh", "UnitName"]) || "").trim();
      const amount = volumeAggParseNumber(
        volumeAggPickField(row, ["AmountIncludingVAT", "AmountIncludingAdjust", "Amount", "TotalAmount", "ThanhTien"]) || 0,
      );
      const seller =
        String(
          volumeAggPickField(row, [
            "SalesName",
            "EmployeeName",
            "StaffName",
            "SalesStaffName",
            "UserName",
            "FullName",
            "Employee",
            "EmpName",
            "SellerName",
          ]) || "",
        ).trim() || "Không rõ người bán";
      const byShop = agg[code] || (agg[code] = {});
      const shopAgg = byShop[shopCode] || (byShop[shopCode] = { units: {}, amount: 0, employees: {} });
      shopAgg.units[unitLabel] = (shopAgg.units[unitLabel] || 0) + qty;
      shopAgg.amount += amount;
      const emp = shopAgg.employees[seller] || (shopAgg.employees[seller] = { units: {}, amount: 0 });
      emp.units[unitLabel] = (emp.units[unitLabel] || 0) + qty;
      emp.amount += amount;
    }
  }
  return { month: monthKey, updatedAt, names, agg, totalRows };
}

function volumeMonthKey(year, monthIndex) {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
}

function volumeMonthRange(year, monthIndex) {
  const pad = (n) => String(n).padStart(2, "0");
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return {
    start: `${year}-${pad(monthIndex + 1)}-01 00:00:00`,
    end: `${year}-${pad(monthIndex + 1)}-${pad(lastDay)} 23:59:59`,
  };
}

// Writes the current-month snapshot (only from a fully fresh sales_report
// pass) and backfills closed months 1..3 back that are not final yet.
// Never throws: archive problems must not break the sync run.
async function syncVolumeSalesArchive({ db, shops, loginData, shopResults, failedShops }) {
  const vnNow = getVietnamTimeComponents(new Date());
  const nowIso = new Date().toISOString();

  let configSnapshot = null;
  try {
    const configSnap = await db.ref("hidden_products/volume_products").once("value");
    configSnapshot = configSnap.val() || null;
  } catch (configError) {
    console.warn("[volume_archive] Không đọc được bộ khoán hiện tại (vẫn lưu, config=null):", configError.message);
  }

  // 1) Current month snapshot — insurance copy, refreshed every run; the
  //    authoritative freeze is the backfill below once the month closes.
  const currentKey = volumeMonthKey(vnNow.year, vnNow.month);
  const anyCarried = (shopResults || []).some((result) => result && result.carriedPrevious);
  if (failedShops.length === 0 && !anyCarried) {
    try {
      const built = buildVolumeSalesAgg(
        (shopResults || []).map((result) => ({ shopCode: result.shop.ShopCode, rows: result.mappedArray })),
        currentKey,
        nowIso,
      );
      if (built.totalRows > 0) {
        await db.ref(`hidden_products/volume_sales_archive/${currentKey}`).set({
          month: currentKey,
          complete: false,
          closedAt: null,
          updatedAt: nowIso,
          source: "sync",
          config: configSnapshot,
          names: built.names,
          agg: built.agg,
          totalRows: built.totalRows,
        });
        console.log(`[volume_archive] Đã chụp tháng hiện tại ${currentKey}: ${built.totalRows} dòng, ${Object.keys(built.agg).length} mã.`);
      } else {
        console.warn(`[volume_archive] Bỏ qua chụp tháng ${currentKey}: chưa có dòng bán hàng nào.`);
      }
    } catch (snapshotError) {
      console.warn("[volume_archive] Lỗi chụp tháng hiện tại (bỏ qua):", snapshotError.message);
    }
  } else {
    console.warn(
      `[volume_archive] Bỏ qua chụp tháng ${currentKey}: lượt sales_report chưa tươi hoàn toàn (failed=${failedShops.length}, carried=${anyCarried}).`,
    );
  }

  // 2) Backfill closed months (1..3 months back) that are not final yet.
  for (let offset = 1; offset <= 3; offset++) {
    let year = vnNow.year;
    let monthIndex = vnNow.month - offset;
    while (monthIndex < 0) {
      monthIndex += 12;
      year -= 1;
    }
    const monthKey = volumeMonthKey(year, monthIndex);
    try {
      const existing = await db.ref(`hidden_products/volume_sales_archive/${monthKey}/complete`).once("value");
      if (existing.val() === true) {
        continue;
      }
      const range = volumeMonthRange(year, monthIndex);
      console.log(`[volume_archive] Backfill tháng ${monthKey}: tải ${range.start} -> ${range.end} cho ${shops.length} shop...`);
      const fetched = await mapWithConcurrency(shops, SHOP_CONCURRENCY, async (shop) => {
        const responseData = await requestUpharma("/SalesInvoice/GetReportSalesByShop", {
          TimeStart: range.start,
          TimeEnd: range.end,
          Search: "",
          PageNumber: 1,
          NumberRow: 100000,
          Token: loginData.Token,
          uPharmaID: String(loginData.UserInfo.uPharmaID),
          ShopCode: shop.ShopCode,
          ShopLst: shop.ShopCode,
        });
        if (responseData && responseData.RespCode !== undefined && responseData.RespCode !== 0) {
          throw new Error(`API RespCode=${responseData.RespCode} ${responseData.RespText || ""}`.trim());
        }
        return { shopCode: shop.ShopCode, rows: extractArray(responseData) };
      });
      const emptyShops = fetched.filter((entry) => !entry.rows || entry.rows.length === 0);
      if (emptyShops.length > 0) {
        console.warn(
          `[volume_archive] Hoãn backfill ${monthKey}: shop không có dữ liệu tháng này: ${emptyShops.map((e) => e.shopCode).join(", ")}. Sẽ thử lại ở lượt đồng bộ sau.`,
        );
        continue;
      }
      const built = buildVolumeSalesAgg(fetched, monthKey, nowIso);
      if (built.totalRows <= 0) {
        console.warn(`[volume_archive] Hoãn backfill ${monthKey}: tổng số dòng bằng 0.`);
        continue;
      }
      await db.ref(`hidden_products/volume_sales_archive/${monthKey}`).set({
        month: monthKey,
        complete: true,
        closedAt: nowIso,
        updatedAt: nowIso,
        source: "backfill",
        config: configSnapshot,
        names: built.names,
        agg: built.agg,
        totalRows: built.totalRows,
      });
      console.log(
        `[volume_archive] ✅ Đã chốt tháng ${monthKey}: ${built.totalRows} dòng, ${Object.keys(built.agg).length} mã (mỗi shop: ${fetched
          .map((e) => `${e.shopCode}=${e.rows.length}`)
          .join(", ")}).`,
      );
    } catch (backfillError) {
      console.warn(`[volume_archive] Lỗi backfill tháng ${monthKey} (sẽ thử lại ở lượt sau):`, backfillError.message);
    }
  }
}
// ── VOLUME SALES ARCHIVE END ──

async function run() {
  if (!UPHARMA_USERNAME || !UPHARMA_PASSWORD) {
    console.error("Thiếu UPHARMA_USERNAME hoặc UPHARMA_PASSWORD");
    clearInterval(heartbeatTimer);
    process.exit(1);
  }

  console.log("Đăng nhập...");
  const loginData = await requestUpharma("/User/UserLogin", {
    UserName: UPHARMA_USERNAME,
    Password: UPHARMA_PASSWORD,
  });

  if (loginData.RespCode !== 0 || !loginData.Token) {
    console.error("Đăng nhập thất bại:", loginData.RespText);
    clearInterval(heartbeatTimer);
    process.exit(1);
  }

  const allShops = loginData.UserInfo?.ShopLst || [];
  // Áp cấu hình ẩn/hiện nhà thuốc từ trang Cài đặt (Firebase hidden_products/shop_visibility):
  // chỉ gọi API cho các shop đang hiện. Lỗi đọc cấu hình → fail-open đồng bộ tất cả.
  const { hidden: hiddenShopCodes } = await loadHiddenShopCodes(db);
  const shops = resolveShopsToSync(allShops, hiddenShopCodes);
  const skippedHidden = allShops.filter((shop) => hiddenShopCodes.has(shop.ShopCode));
  if (skippedHidden.length > 0) {
    console.log(
      `[shop-visibility] Bỏ qua ${skippedHidden.length} shop đang ẩn (không gọi API): ${skippedHidden
        .map((s) => s.ShopCode)
        .join(", ")}`
    );
  }
  console.log(`[shop-visibility] Sẽ đồng bộ ${shops.length}/${allShops.length} shop.`);
  const syncStartedAt = new Date().toISOString();
  
  if (shops.length === 0) {
    console.error("Không có nhà thuốc hợp lệ sau khi filter.");
    clearInterval(heartbeatTimer);
    process.exit(1);
  }

  // Rewrite ShopLst to only include valid shops
  loginData.UserInfo.ShopLst = shops;

  // Restore JSON output for frontend compatibility (sanitized)
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const sanitizedLoginData = sanitizePIIDeep(loginData);
  fs.writeFileSync(path.join(DATA_DIR, 'login.json'), JSON.stringify(sanitizedLoginData, null, 2));
  console.log("Đã lưu login.json (đã ẩn danh PII)");

  if (db) {
    // SECURITY FIX (2026-10-16): never push raw loginData (contains auth Token)
    // to Firebase. Reuse the sanitized copy and strip any token fields.
    const loginForFirebase = sanitizePIIDeep(loginData);
    delete loginForFirebase.Token;
    delete loginForFirebase.token;
    delete loginForFirebase.Password;
    delete loginForFirebase.password;
    await db.ref(`users_by_username/${UPHARMA_USERNAME}/login_info`).set({
      ...loginForFirebase,
      fetchedAt: new Date().toISOString()
    });
    
    // Store allowed_shops as a map for Firebase Rules compatibility
    const allowedShopsMap = {};
    shops.forEach(shop => {
      allowedShopsMap[shop.ShopCode] = true;
    });
    await db.ref(`users_by_username/${UPHARMA_USERNAME}/allowed_shops`).set(allowedShopsMap);
    console.log(`Đã push login data và allowed_shops (dạng map) cho ${UPHARMA_USERNAME} lên Firebase RTDB`);
  }

  const allShopsData = {
    inventory: {},
    sales_speed: {},
    transfer_process: {},
    product_off: {},
    product_follower: {},
    statistics_shop: {},
    dashboard_statistics: {},
    dashboard_customers: {},
    key_products: {},
    out_of_stock: {}
  };

  const resources = [
    'inventory',
    'invoices',
    'messages',
    'employees',
    'orders',
    'sales_speed',
    'statistics_shop',
    'customer_new',
    'dashboard_statistics',
    'dashboard_customers',
    'key_products',
    'transfer_process',
    'product_off',
    'product_follower',
    'sales_report',
  ];
  
  for (const resourceName of resources) {
    console.log(`\n[resource] START ${resourceName} (${shops.length} shop)`);
    const config = getResourceConfig(resourceName);
    const data = [];
    const failedShops = [];

    const shopResults = await mapWithConcurrency(shops, SHOP_CONCURRENCY, async (shop) => {
      const startedAt = Date.now();
      console.log(`[${resourceName}] START ${shop.ShopCode}`);

      try {
        const responseData = await requestUpharma(config.pathname, {
          ...config.payload(),
          Token: loginData.Token,
          uPharmaID: String(loginData.UserInfo.uPharmaID),
          ShopCode: shop.ShopCode,
          ShopLst: shop.ShopCode, // Some APIs like GetReportSalesSpeed use ShopLst
        });

        const arrayData = extractArray(responseData);
        let mappedArray = arrayData.map((item) => ({
          ...item,
          __shopCode: shop.ShopCode,
          __shopName: shop.ShopName,
        }));

        if (resourceName === 'key_products') {
          const expanded = [];
          const childKeys = ["SalesLineLst", "OrderLineLst", "ProductLst", "DetailLst", "Details", "Items", "items"];
          
          for (const parent of mappedArray) {
            const childList = childKeys
              .map((key) => parent[key])
              .find((candidate) => Array.isArray(candidate));
              
            if (!childList || childList.length === 0) {
              expanded.push(parent);
              continue;
            }
            
            for (const child of childList) {
              if (!child || typeof child !== "object" || Array.isArray(child)) {
                continue;
              }
              expanded.push({
                ...parent,
                ...child,
              });
            }
          }

          let totalAmount = 0;
          const grouped = new Map();
          for (const row of expanded) {
            const pCode = String(row["ProductCode"] || row["ItemCode"] || row["Code"] || row["MaSP"] || row["ProductID"] || "").trim();
            const pName = String(row["ProductName"] || row["ItemName"] || row["Name"] || row["TenSP"] || "").trim();
            if (!pCode) continue;

            const pNameUpper = pName.toUpperCase();
            const pCodeUpper = pCode.toUpperCase();
            // FIX (2026-10-16): same as app isExcludedProduct — never use startsWith("VC")
            // (would silently drop real products like Vitamin C).
            if (pNameUpper.includes("VOUCHER") || pCodeUpper.includes("VOUCHER")) {
              continue;
            }

            const amount = Number(row["Amount"] || row["AmountIncludingVAT"] || row["TotalAmount"] || row["ThanhTien"]) || 0;
            const quantity = Number(row["Quantity"]) || 0;
            const amountIncludingVAT = Number(row["AmountIncludingVAT"] || amount) || 0;
            const amountIncludingAdjust = Number(row["AmountIncludingAdjust"]) || 0;

            totalAmount += amount;
            
            if (grouped.has(pCode)) {
              const existing = grouped.get(pCode);
              existing.amount += amount;
              existing.quantity += quantity;
              existing.amountIncludingVAT += amountIncludingVAT;
              existing.amountIncludingAdjust += amountIncludingAdjust;
              existing.totalAmount = existing.amountIncludingVAT;
            } else {
              grouped.set(pCode, {
                rowKey: `${shop.ShopCode}|${pCode}`,
                shopCode: shop.ShopCode,
                productCode: pCode,
                productName: pName,
                amount: amount,
                quantity: quantity,
                amountIncludingVAT: amountIncludingVAT,
                amountIncludingAdjust: amountIncludingAdjust,
                totalAmount: amountIncludingVAT,
              });
            }
          }
          
          const keyRows = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
          
          const finalKeyRows = [];
          let runningTotal = 0;
          for (const row of keyRows) {
            runningTotal += row.amount;
            row.percentOfTotal = totalAmount > 0 ? Number(((row.amount / totalAmount) * 100).toFixed(2)) : 0;
            row.cumulativePercent = totalAmount > 0 ? Number(((runningTotal / totalAmount) * 100).toFixed(2)) : 0;
            finalKeyRows.push(row);
            
            if (row.cumulativePercent >= 80) {
              break;
            }
          }
          mappedArray = finalKeyRows;
        }

        const isDashboardResource = resourceName === 'dashboard_statistics' || resourceName === 'dashboard_customers';
        const payloadData = isDashboardResource ? responseData : mappedArray;
        const hasError = Boolean(responseData && (
          (responseData.RespCode !== undefined && responseData.RespCode !== 0) ||
          (responseData.data && responseData.data.RespCode !== undefined && responseData.data.RespCode !== 0) ||
          (typeof responseData.RespText === 'string' && responseData.RespText.toLowerCase().includes('timeout')) ||
          (responseData.data && typeof responseData.data.RespText === 'string' && responseData.data.RespText.toLowerCase().includes('timeout'))
        ));

        // SAFETY (2026-11-14): an error response — or a "successful" but EMPTY
        // one — must never overwrite good Firebase data, and must never feed
        // the precalculation as if it were real data. Fall back to the
        // previous node so downstream steps work on best-known data; when no
        // previous data exists the shop stays ABSENT from allShopsData, which
        // is exactly what the per-node precalculation guards test for.
        let effectiveArray = mappedArray;
        let carriedPrevious = false;
        let skipWrite = hasError;
        if (db && !isDashboardResource && (hasError || mappedArray.length === 0)) {
          const previousData = await readPreviousResourceData(db, shop.ShopCode, resourceName);
          if (Array.isArray(previousData) && previousData.length > 0) {
            effectiveArray = previousData;
            carriedPrevious = true;
            skipWrite = true;
            if (!hasError) {
              console.warn(`[${resourceName}] ${shop.ShopCode}: API trả về 0 bản ghi nhưng dữ liệu cũ có ${previousData.length} — giữ dữ liệu cũ, bỏ qua ghi đè.`);
            }
          }
        }

        if (allShopsData[resourceName] && (!hasError || carriedPrevious)) {
          allShopsData[resourceName][shop.ShopCode] = effectiveArray;
        }

        if (resourceName === 'statistics_shop' && !hasError) {
          allShopsData.statistics_shop_raw = allShopsData.statistics_shop_raw || {};
          allShopsData.statistics_shop_raw[shop.ShopCode] = responseData;
        }

        if (db && !skipWrite) {
          await db.ref(`shops/${shop.ShopCode}/upharma_data/${resourceName}`).set({
            success: true,
            resource: resourceName,
            shop: {
              ShopCode: shop.ShopCode,
              ShopName: shop.ShopName,
            },
            data: payloadData,
            fetchedAt: new Date().toISOString(),
          });
        }

        if (hasError) {
          console.warn(`[Firebase Fetch] Bỏ qua push ${resourceName} của shop ${shop.ShopCode} lên Firebase RTDB do phát hiện lỗi hoặc timeout từ Upharma API.`);
        }

        console.log(`[${resourceName}] DONE ${shop.ShopCode} (${effectiveArray.length} records, ${Math.round((Date.now() - startedAt) / 1000)}s)`);
        return { shop, mappedArray: effectiveArray, carriedPrevious };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[${resourceName}] FAIL ${shop.ShopCode}: ${message}`);
        failedShops.push(`${shop.ShopCode}: ${message}`);
        // SAFETY (2026-11-14): keep best-known data flowing to downstream
        // steps; without previous data the shop stays absent from
        // allShopsData and the per-node guards will skip it.
        if (db && allShopsData[resourceName]) {
          const previousData = await readPreviousResourceData(db, shop.ShopCode, resourceName);
          if (Array.isArray(previousData) && previousData.length > 0) {
            allShopsData[resourceName][shop.ShopCode] = previousData;
            return { shop, mappedArray: previousData, carriedPrevious: true };
          }
        }
        return { shop, mappedArray: [], carriedPrevious: false };
      }
    });

    for (const result of shopResults) {
      data.push(...result.mappedArray);
    }

    // Sales-volume monthly archive: snapshot the current month and backfill
    // recently closed months into hidden_products/volume_sales_archive.
    // Fully guarded — an archive failure never breaks the sync run.
    if (resourceName === 'sales_report' && db) {
      try {
        await syncVolumeSalesArchive({ db, shops, loginData, shopResults, failedShops });
      } catch (archiveError) {
        console.warn(
          `[volume_archive] Lỗi lưu trữ hàng sản lượng (bỏ qua): ${archiveError instanceof Error ? archiveError.message : String(archiveError)}`,
        );
      }
    }

    // Daily stock snapshot: freeze today's stock per shop so count review
    // compares sheets against their own counting day. Fully guarded.
    if (resourceName === 'inventory' && db) {
      try {
        await syncStockSnapshots({ db, shopResults });
      } catch (snapshotError) {
        console.warn(
          `[stock_snapshot] Lỗi chụp tồn kho theo ngày (bỏ qua): ${snapshotError instanceof Error ? snapshotError.message : String(snapshotError)}`,
        );
      }
    }

    const resourceData = {
      success: true,
      resource: resourceName,
      user: {
        uPharmaID: loginData.UserInfo.uPharmaID,
        FullName: loginData.UserInfo.FullName,
        Email: loginData.UserInfo.Email,
      },
      shops: shops,
      data,
      failedShops,
      syncedAt: syncStartedAt,
      fetchedAt: new Date().toISOString(),
    };

    // Restore JSON output for frontend compatibility (sanitized)
    const sanitizedResourceData = sanitizePIIDeep(resourceData);
    fs.writeFileSync(path.join(DATA_DIR, `${resourceName}.json`), JSON.stringify(sanitizedResourceData, null, 2));
    console.log(`[resource] DONE ${resourceName}. Đã lưu ${resourceName}.json (đã ẩn danh PII)`);
  }

  await calculateAndUploadSummaries(shops, allShopsData, db, loginData, hiddenShopCodes);

  // Danh mục sản phẩm toàn hệ thống (GetItemLstWithFollower) → /product_catalog (lọc bỏ KM và Hàng Bỏ)
  await fetchAndUploadProductCatalog(loginData, db, allShopsData);

  // Slim per-shop catalogs for staff inventory counting → /shop_catalog/<shopCode>
  // (product code + name + unit only; never quantities or prices)
  await uploadShopCatalogs(db, shops, allShopsData);

  // Make sure the database rules contain the staff-account nodes, so the
  // accounts page works without anyone pasting rules in the Firebase Console.
  await ensureStaffRules();

  // Tự động tính toán và lưu cache gợi ý điều chuyển hàng cận date → /transfer_suggestions_cache/<shopCode>
  // (Đọc từ national_inventory_cache có sẵn trên Firebase, chỉ mất vài giây thay vì 2 giờ)
  await generateTransferSuggestionsForShops(shops, allShopsData, db, loginData);
  
  console.log("Hoàn thành fetch data!");
  clearInterval(heartbeatTimer);
  if (db) {
    process.exit(0);
  }
}

/**
 * Trích xuất danh sách mã SP bị ngưng kinh doanh / hàng dừng từ allShopsData.product_off
 */
function getStoppedProductSet(allShopsData) {
  const set = new Set();
  if (allShopsData && allShopsData.product_off) {
    for (const [, rows] of Object.entries(allShopsData.product_off)) {
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const code = String(r.ProductID || r.ProductCode || r.Product_ID || r.MaSP || r.ItemCode || r.Code || "").trim().toUpperCase();
          if (code) set.add(code);
        }
      }
    }
  }
  return set;
}

/**
 * Kiểm tra xem sản phẩm có phải là hàng Khuyến Mãi (KM) không
 */
function isKmProduct(code, name) {
  const c = String(code || "").trim().toUpperCase();
  const n = String(name || "").trim().toUpperCase();
  if (!c && !n) return false;
  if (c.startsWith("KM") || n.startsWith("KM")) return true;
  if (/\bKM\b/i.test(c) || /\bKM\b/i.test(n)) return true;
  return false;
}

/**
 * Kiểm tra xem sản phẩm có phải là Hàng Bỏ / Hàng Dừng kinh doanh không
 */
function isOffProduct(code, name, row, stoppedProductSet) {
  const c = String(code || "").trim().toUpperCase();
  if (c && stoppedProductSet && stoppedProductSet.has(c)) return true;
  const n = String(name || "").trim().toLowerCase();
  if (n.includes("hàng dừng") || n.includes("ngừng kinh doanh") || n.includes("hang dung") || n.includes("ngung kinh doanh")) return true;
  if (row) {
    const regType = String(pick(row, ["RegisterType", "Register_Type", "LoaiDangKy", "LoaiDK", "StatusName"])).trim().toLowerCase();
    if (regType.includes("hàng dừng") || regType.includes("hang dung") || regType.includes("ngừng kinh doanh") || regType.includes("ngung kinh doanh") || regType.includes("bỏ")) return true;
    if (row.IsOff === true || row.IsDelete === true || row.IsDiscontinued === true || row.IsStop === true) return true;
  }
  return false;
}

/**
 * Lấy danh sách mã SP unique từ sales_speed của tất cả shop,
 * gọi GetExistProductLst (toàn quốc) theo batch 20 song song,
 * upload kết quả lên Firebase RTDB /national_inventory_cache
 */
async function fetchAndUploadNationalInventoryCache(loginData, allShopsData, db) {
  console.log("\n[national_cache] Bắt đầu xây dựng national_inventory_cache từ GetExistProductLst...");

  const productSet = new Set();

  // 1. Thu thập từ key_products, slow_selling, out_of_stock, stable_consumption
  const priorityResources = ['key_products', 'slow_selling', 'out_of_stock', 'stable_consumption'];
  for (const resName of priorityResources) {
    for (const [, rows] of Object.entries(allShopsData[resName] || {})) {
      if (Array.isArray(rows)) {
        for (const row of rows) {
          const code = String(row.ProductID || row.ProductCode || row.productCode || "").trim();
          if (code) productSet.add(code);
        }
      }
    }
  }

  // 2. Thu thập từ inventory và sales_speed (chỉ lấy SP có số lượng hoặc doanh số > 0)
  for (const [, rows] of Object.entries(allShopsData.sales_speed || {})) {
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const code = String(row.ProductID || row.ProductCode || "").trim();
        const qty = Number(row.Quantity || row.Amount || row.TotalAmount || 0);
        if (code && qty > 0) productSet.add(code);
      }
    }
  }
  for (const [, rows] of Object.entries(allShopsData.inventory || {})) {
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const code = String(row.ProductID || row.ProductCode || row.ItemCode || row.MaSP || "").trim();
        const qty = Number(row.QuantityExist || row.Quantity || 0);
        if (code && qty > 0) productSet.add(code);
      }
    }
  }

  const stoppedSet = getStoppedProductSet(allShopsData);
  const rawCodes = Array.from(productSet);
  const productCodes = rawCodes.filter((code) => !isKmProduct(code, "") && !isOffProduct(code, "", null, stoppedSet));

  console.log(`[national_cache] Tìm thấy ${rawCodes.length} mã SP unique → lọc còn ${productCodes.length} mã hoạt động sạch (loại bỏ KM & Hàng bỏ)`);

  if (productCodes.length === 0) {
    console.warn("[national_cache] Không có mã SP nào để xử lý, bỏ qua.");
    return;
  }

  const BATCH_SIZE = 20;
  let doneCount = 0;
  let failCount = 0;

  for (let i = 0; i < productCodes.length; i += BATCH_SIZE) {
    const batch = productCodes.slice(i, i + BATCH_SIZE);
    const batchUpdates = {};

    await Promise.all(
      batch.map(async (code) => {
        try {
          const res = await requestUpharma("/Report/GetExistProductLst", {
            Token: loginData.Token,
            uPharmaID: String(loginData.UserInfo.uPharmaID),
            ProductID: code,
          });

          let rawStores = [];
          if (Array.isArray(res)) {
            rawStores = res;
          } else if (res && typeof res === "object") {
            rawStores = res.InventoryLst || res.ExistProductLst || res.StoreLst || res.Data || res.data || res.DataLst || [];
          }

          const stores = rawStores
            .filter((s) => {
              const storeType = String(s.StoreType || "").toLowerCase();
              const storeCode = String(s.StoreCode || "").toUpperCase();
              return !storeType.includes("kho") && !storeCode.startsWith("KHO") && !storeCode.startsWith("DN") && storeCode !== "";
            })
            .map((s) => ({
              StoreCode: String(s.StoreCode || "").trim(),
              StoreName: String(s.StoreName || "").trim(),
              StoreType: String(s.StoreType || ""),
              Quantity: Number(s.QuantityExist ?? s.Quantity ?? 0),
              QuantityAVG: Number(s.QuantityAVG ?? s.AVGQuantity ?? s.Quantity ?? 0),
              UnitOfMeasure: String(s.UnitOfMeasure || s.Unit || "Hộp"),
            }))
            .filter((s) => s.StoreCode && (s.Quantity > 0 || s.QuantityAVG > 0))
            .sort((a, b) => b.QuantityAVG - a.QuantityAVG);

          const safeCode = sanitizeFirebaseKey(code);
          batchUpdates[`national_inventory_cache/${safeCode}`] = {
            productID: safeCode,
            shops: stores,
            updatedAt: Date.now(),
          };
          doneCount++;
        } catch (err) {
          failCount++;
        }
      })
    );

    if (db && Object.keys(batchUpdates).length > 0) {
      try {
        await db.ref().update(batchUpdates);
      } catch (err) {
        console.warn(`[national_cache] Lỗi update batch Firebase:`, err.message);
      }
    }

    if ((i + BATCH_SIZE) % 100 === 0 || i + BATCH_SIZE >= productCodes.length) {
      console.log(`[national_cache] Tiến độ: ${Math.min(i + BATCH_SIZE, productCodes.length)}/${productCodes.length} mã SP (✓ ${doneCount} thành công, ✗ ${failCount} bỏ qua)`);
    }

    await new Promise((r) => setTimeout(r, 30));
  }

  console.log(`[national_cache] ✅ Hoàn thành! ${doneCount} mã SP đã được cập nhật thành công lên Firebase RTDB.`);
}

function getDaysRemaining(dateText) {
  if (!dateText) return null;
  const str = String(dateText).trim();
  // "Today" is the Vietnam calendar day — the sync runs on UTC servers,
  // whose local date lags Vietnam by up to 7 hours.
  const vnToday = getVietnamTimeComponents();
  const now = new Date(vnToday.year, vnToday.month, vnToday.day);
  const d = new Date(str.replace(' ', 'T'));
  if (!isNaN(d.getTime())) {
    return Math.round((d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  }
  const parts = str.split(/[-/T ]/);
  if (parts.length >= 3) {
    let day, month, year;
    if (parts[2].length === 4) {
      day = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10) - 1;
      year = parseInt(parts[2], 10);
    } else if (parts[0].length === 4) {
      year = parseInt(parts[0], 10);
      month = parseInt(parts[1], 10) - 1;
      day = parseInt(parts[2], 10);
    }
    if (year && !isNaN(month) && day) {
      const exp = new Date(year, month, day);
      return Math.round((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    }
  }
  return null;
}

/**
 * Tự động tính toán và lưu cache gợi ý điều chuyển hàng cận date cho từng nhà thuốc
 */
async function generateTransferSuggestionsForShops(shops, allShopsData, db, loginData) {
  if (!db) return;
  console.log("\n[transfer_suggestions] Đang tổng hợp và lưu gợi ý điều chuyển cho các nhà thuốc...");

  const TIMEOUT_MS = 60000;
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error("Timeout 60s")), TIMEOUT_MS);
  });

  try {
    await Promise.race([
      (async () => {
        // 1. Chỉ tìm các mã cận date thực tế của các shop user
        const expiringCodeSet = new Set();
        for (const shop of shops) {
          const invRows = allShopsData.inventory[shop.ShopCode] || [];
          for (const row of invRows) {
            const pCode = String(row.ProductID || row.ProductCode || row.ItemCode || "").trim();
            const expText = String(
              row.ExpirationDate || row.ExpDate || row.ExpireDate || row.ExpiredDate || row.ExpiryDate || row.DateExpire || row.HSD || ""
            ).trim();
            const days = getDaysRemaining(expText);
            const qty = Number(row.QuantityExist ?? row.Quantity ?? 0);
            if (pCode && qty > 0 && days !== null && days >= 0 && days <= 365) {
              expiringCodeSet.add(pCode);
            }
          }
        }

        const uniqueCodes = Array.from(expiringCodeSet);
        console.log(`[transfer_suggestions] Tìm thấy ${uniqueCodes.length} mã SP cận date của các shop. Đang nạp dữ liệu toàn quốc...`);

        // 2. Tải cache toàn quốc cho các mã này theo batch nhỏ (25 mã/lần), TUYỆT ĐỐI KHÔNG TẢI 40MB CẢ CÂY
        const nationalCache = {};
        const BATCH_SIZE = 25;
        for (let i = 0; i < uniqueCodes.length; i += BATCH_SIZE) {
          const chunk = uniqueCodes.slice(i, i + BATCH_SIZE);
          await Promise.all(
            chunk.map(async (code) => {
              try {
                const safeCode = sanitizeFirebaseKey(code);
                const snap = await Promise.race([
                  db.ref(`national_inventory_cache/${safeCode}`).once("value"),
                  new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 3000)),
                ]);
                const val = snap?.val();
                if (val && Array.isArray(val.shops)) {
                  nationalCache[safeCode] = val;
                  nationalCache[code] = val;
                }
              } catch {}
            })
          );
        }

        console.log(`[transfer_suggestions] Đã lấy thành công ${Object.keys(nationalCache).length} mã từ cache toàn quốc.`);

function computeTransferSuggestionsForList(expiringStockList, nationalCache) {
  const suggestions = [];

  for (let idx = 0; idx < expiringStockList.length; idx++) {
    const item = expiringStockList[idx];
    const pCode = item.productCode;
    const qty = Number(item.quantity || 0);
    const days = item.daysRemaining;

    if (!pCode || qty < 1 || days === null || days < 0 || days > 365) continue;

    const safeCode = sanitizeFirebaseKey(pCode);
    const upperCode = pCode.toUpperCase();
    const entry = nationalCache[safeCode] || nationalCache[pCode] || nationalCache[upperCode];

    if (!entry || !Array.isArray(entry.shops) || entry.shops.length === 0) continue;

    // Lọc bỏ chính shop nguồn và kho
    const candidates = entry.shops.filter((d) => d.StoreCode !== item.shopCode && !isWarehouseStore(d));
    if (candidates.length === 0) continue;

    const sourceProvince = getShopProvince(item.shopName);

    // Phân 4 cấp ưu tiên để luôn chọn đủ 5 nhà thuốc:
    // 1. Nội tỉnh bán tốt (QuantityAVG > 0)
    const sameProvSales = candidates
      .filter((d) => getShopProvince(d.StoreName) === sourceProvince && Number(d.QuantityAVG || d.AVGQuantity || 0) > 0)
      .sort((a, b) => Number(b.QuantityAVG || 0) - Number(a.QuantityAVG || 0));

    // 2. Nội tỉnh khác (QuantityAVG <= 0, ưu tiên giữ hàng trong tỉnh)
    const sameProvOther = candidates
      .filter((d) => getShopProvince(d.StoreName) === sourceProvince && Number(d.QuantityAVG || d.AVGQuantity || 0) <= 0)
      .sort((a, b) => Number(b.Quantity || 0) - Number(a.Quantity || 0));

    // 3. Ngoại tỉnh bán tốt (QuantityAVG > 0)
    const otherProvSales = candidates
      .filter((d) => getShopProvince(d.StoreName) !== sourceProvince && Number(d.QuantityAVG || d.AVGQuantity || 0) > 0)
      .sort((a, b) => Number(b.QuantityAVG || 0) - Number(a.QuantityAVG || 0));

    // 4. Ngoại tỉnh khác (QuantityAVG <= 0, dự phòng để đủ 5 shop)
    const otherProvOther = candidates
      .filter((d) => getShopProvince(d.StoreName) !== sourceProvince && Number(d.QuantityAVG || d.AVGQuantity || 0) <= 0)
      .sort((a, b) => Number(b.Quantity || 0) - Number(a.Quantity || 0));

    // Bắt buộc lấy đúng 5 nhà thuốc (ưu tiên nội tỉnh tuyệt đối)
    const ordered = [...sameProvSales, ...sameProvOther, ...otherProvSales, ...otherProvOther].slice(0, 5);

    ordered.forEach((dest, rankIdx) => {
      const isSame = sourceProvince === getShopProvince(dest.StoreName);
      const avg = Number(dest.QuantityAVG || 0);
      const suggestedQty = avg > 0
        ? Math.max(1, Math.min(Math.floor(qty), Math.round(avg || 1)))
        : Math.max(1, Math.min(Math.floor(qty), 2));

      suggestions.push({
        key: `${item.key || item.shopCode}_${dest.StoreCode}_${rankIdx}`,
        productCode: pCode,
        productName: item.productName,
        unit: item.unit || "Hộp",
        lot: item.lot || "N/A",
        expiryText: item.expiryText,
        daysRemaining: days,
        fromShopCode: item.shopCode,
        fromShopName: item.shopName,
        toShopCode: dest.StoreCode,
        toShopName: dest.StoreName,
        sourceQuantity: qty,
        destAvgSales: avg,
        suggestedQty,
        isSameProvince: isSame,
        rank: rankIdx + 1,
      });
    });
  }

  // Gom nhóm theo fromShopCode + productCode
  const groupMap = new Map();
  for (const item of suggestions) {
    const gKey = `${item.fromShopCode}|${item.productCode}`;
    if (!groupMap.has(gKey)) groupMap.set(gKey, []);
    groupMap.get(gKey).push(item);
  }

  const groupedSuggestions = [];
  groupMap.forEach((items) => {
    if (items.length === 0) return;
    const first = items[0];
    let minDays = first.daysRemaining;
    let minExpiryText = first.expiryText;
    for (const it of items) {
      if (it.daysRemaining < minDays) {
        minDays = it.daysRemaining;
        minExpiryText = it.expiryText;
      }
    }
    const totalSuggestedQty = items.reduce((sum, i) => sum + i.suggestedQty, 0);
    const sameProvCount = items.filter((i) => i.isSameProvince).length;

    groupedSuggestions.push({
      productCode: first.productCode,
      productName: first.productName,
      fromShopCode: first.fromShopCode,
      fromShopName: first.fromShopName,
      unit: first.unit,
      lot: first.lot,
      minDaysRemaining: minDays,
      minExpiryText,
      totalSourceQuantity: first.sourceQuantity,
      totalSuggestedQty,
      suggestionCount: items.length,
      sameProvinceCount: sameProvCount,
      sourceShops: [`${first.fromShopCode} - ${first.fromShopName}`],
      items: items.sort((a, b) => a.rank - b.rank),
    });
  });

  // Tính bucketCounts
  const allKeys = new Set();
  const dangerKeys = new Set();
  const warningKeys = new Set();
  const safeKeys = new Set();
  let allQty = 0, dangerQty = 0, warningQty = 0, safeQty = 0;

  for (const item of suggestions) {
    const k = `${item.fromShopCode}|${item.productCode}`;
    allKeys.add(k);
    allQty += item.suggestedQty;

    if (item.daysRemaining >= 0 && item.daysRemaining <= 90) {
      dangerKeys.add(k);
      dangerQty += item.suggestedQty;
    }
    if (item.daysRemaining > 90 && item.daysRemaining <= 180) {
      warningKeys.add(k);
      warningQty += item.suggestedQty;
    }
    if (item.daysRemaining >= 0 && item.daysRemaining <= 365) {
      safeKeys.add(k);
      safeQty += item.suggestedQty;
    }
  }

  const total = allKeys.size || 1;
  const bucketCounts = {
    all: allKeys.size,
    allQty,
    allRate: "100,00",
    danger: dangerKeys.size,
    dangerQty,
    dangerRate: ((dangerKeys.size / total) * 100).toFixed(2).replace(".", ","),
    warning: warningKeys.size,
    warningQty,
    warningRate: ((warningKeys.size / total) * 100).toFixed(2).replace(".", ","),
    safe: safeKeys.size,
    safeQty,
    safeRate: ((safeKeys.size / total) * 100).toFixed(2).replace(".", ","),
  };

  return { suggestions, groupedSuggestions, bucketCounts };
}

    const allCombinedExpiringList = [];
    const allCombinedNationalMap = {};

    let shopsMissingInventory = 0;
    for (const shop of shops) {
      const sc = shop.ShopCode;
      if (allShopsData.inventory[sc] === undefined || allShopsData.inventory[sc] === null) {
        // SAFETY (2026-11-14): no inventory for this shop in this run (fetch
        // failed and no previous data to carry) — keep its previous
        // transfer_suggestions_cache node instead of overwriting it empty.
        shopsMissingInventory += 1;
        console.warn(`[transfer_suggestions] Bỏ qua ${sc}: không có dữ liệu tồn kho trong lần đồng bộ này, giữ cache cũ.`);
        continue;
      }
      const invRows = allShopsData.inventory[sc];
      const expiringStockList = [];
      const nationalStoreStockMap = {};

      for (let idx = 0; idx < invRows.length; idx++) {
        const row = invRows[idx];
        const pCode = String(row.ProductID || row.ProductCode || row.ItemCode || "").trim();
        const pName = String(row.ProductName || row.ItemName || pCode).trim();
        const qty = Number(row.QuantityExist ?? row.Quantity ?? 0);
        const expText = String(
          row.ExpirationDate || row.ExpDate || row.ExpireDate || row.ExpiredDate || row.ExpiryDate || row.DateExpire || row.HSD || ""
        ).trim();
        const days = getDaysRemaining(expText);

        if (pCode && qty > 0 && days !== null && days >= 0 && days <= 3650) {
          const item = {
            key: `${sc}_${pCode}_${idx}`,
            productCode: pCode,
            productName: pName,
            shopCode: sc,
            shopName: shop.ShopName || sc,
            lot: String(row.LotCode || row.Lot || "N/A"),
            expiryText: expText,
            daysRemaining: days,
            quantity: qty,
            unit: String(row.UnitOfMeasure || row.Unit || "Hộp"),
          };
          expiringStockList.push(item);
          allCombinedExpiringList.push(item);

          const safeCode = sanitizeFirebaseKey(pCode);
          const upperCode = pCode.toUpperCase();
          const entry = nationalCache[safeCode] || nationalCache[pCode] || nationalCache[upperCode];
          if (entry && Array.isArray(entry.shops)) {
            nationalStoreStockMap[pCode] = entry.shops;
            allCombinedNationalMap[pCode] = entry.shops;
          }
        }
      }

      const calcResult = computeTransferSuggestionsForList(expiringStockList, nationalCache);
      const sanitizedShop = sanitizeFirebaseKey(sc);

      await db.ref(`transfer_suggestions_cache/${sanitizedShop}`).set({
        shopCode: sc,
        updatedAt: Date.now(),
        totalExpiringCount: expiringStockList.length,
        groupedSuggestions: calcResult.groupedSuggestions,
        suggestions: calcResult.suggestions,
        bucketCounts: calcResult.bucketCounts,
        expiringStockList,
        nationalStoreStockMap,
      });

      console.log(`[transfer_suggestions] DONE ${sc}: ${calcResult.groupedSuggestions.length} nhóm SP, ${calcResult.suggestions.length} gợi ý`);
    }

    // Tính toán và lưu cho tab "ALL" (Tất cả nhà thuốc)
    // SAFETY (2026-11-14): ALL/SUMMARY aggregate every shop — rebuilding them
    // while a shop contributed nothing would silently shrink the totals, so
    // they are only rewritten when every shop had inventory this run.
    if (shopsMissingInventory > 0) {
      console.warn(`[transfer_suggestions] Bỏ qua ALL/SUMMARY: ${shopsMissingInventory} shop thiếu dữ liệu tồn kho, giữ bản cũ.`);
    } else {
    const allCalcResult = computeTransferSuggestionsForList(allCombinedExpiringList, nationalCache);
    await db.ref("transfer_suggestions_cache/ALL").set({
      shopCode: "ALL",
      updatedAt: Date.now(),
      totalExpiringCount: allCombinedExpiringList.length,
      groupedSuggestions: allCalcResult.groupedSuggestions,
      suggestions: allCalcResult.suggestions,
      bucketCounts: allCalcResult.bucketCounts,
      expiringStockList: allCombinedExpiringList,
      nationalStoreStockMap: allCombinedNationalMap,
    });

    // SUMMARY nhẹ cho AI assistant (node ALL quá lớn ~11MB, không tải nổi phía client)
    const _bc = allCalcResult.bucketCounts || {};
    const _topExpiring = [...allCombinedExpiringList]
      .sort((a, b) => (a.daysRemaining ?? 9999) - (b.daysRemaining ?? 9999) || (b.quantity ?? 0) - (a.quantity ?? 0))
      .slice(0, 30)
      .map((x) => ({ n: x.productName, d: x.daysRemaining, q: x.quantity, u: x.unit, s: x.shopCode }));
    const _topSuggestions = [...(allCalcResult.suggestions || [])]
      .sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999))
      .slice(0, 30)
      .map((x) => ({ n: x.productName, f: x.fromShopCode, t: x.toShopCode, q: x.suggestedQty, u: x.unit, d: x.daysRemaining }));
    await db.ref("transfer_suggestions_cache/SUMMARY").set({
      shopCode: "ALL",
      updatedAt: Date.now(),
      fetchedAt: new Date().toISOString(),
      totalExpiringCount: allCombinedExpiringList.length,
      suggestionCount: (allCalcResult.suggestions || []).length,
      groupCount: (allCalcResult.groupedSuggestions || []).length,
      totalQty: _bc.allQty || 0,
      bucketCounts: {
        danger: _bc.danger || 0,
        dangerQty: _bc.dangerQty || 0,
        warning: _bc.warning || 0,
        warningQty: _bc.warningQty || 0,
        safe: _bc.safe || 0,
        safeQty: _bc.safeQty || 0,
      },
      topExpiring: _topExpiring,
      topSuggestions: _topSuggestions,
    });
    console.log(`[transfer_suggestions] DONE ALL: ${allCalcResult.groupedSuggestions.length} nhóm SP, ${allCalcResult.suggestions.length} gợi ý`);
    }

        console.log("[transfer_suggestions] ✅ Hoàn tất cập nhật pre-computed transfer_suggestions_cache lên Firebase RTDB!");
      })(),
      timeoutPromise,
    ]);
  } catch (err) {
    console.warn(`[transfer_suggestions] Bỏ qua gợi ý điều chuyển (${err.message}). Cronjob vẫn an toàn.`);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Gọi /Product/GetItemLstWithFollower (toàn bộ danh mục) và lưu bản gọn lên Firebase RTDB /product_catalog
 * Lọc bỏ hoàn toàn các sản phẩm Khuyến Mãi (KM) và Hàng Bỏ / Hàng Dừng.
 */
async function fetchAndUploadProductCatalog(loginData, db, allShopsData) {
  console.log("\n[product_catalog] Đang tải danh mục sản phẩm từ GetItemLstWithFollower...");
  try {
    const res = await requestUpharma("/Product/GetItemLstWithFollower", {
      Token: loginData.Token,
      uPharmaID: String(loginData.UserInfo.uPharmaID),
      ProductType: "",
      Search: "",
      NumberRow: 0,
      PageNumber: 0,
    });
    const rows = extractArray(res);
    const stoppedSet = getStoppedProductSet(allShopsData);
    const seen = new Set();
    const items = [];
    let kmCount = 0;
    let offCount = 0;

    for (const p of rows) {
      const c = String(p.ProductID ?? p.ProductCode ?? p.ItemID ?? p.Code ?? "").trim();
      const n = String(p.ProductName ?? p.ItemName ?? p.Name ?? "").trim();
      const u = String(p.UnitOfMeasure ?? p.Unit ?? "").trim();
      if (!c || seen.has(c)) continue;

      // 1. Loại bỏ hàng Khuyến Mãi (KM)
      if (isKmProduct(c, n)) {
        kmCount++;
        continue;
      }
      // 2. Loại bỏ hàng Bỏ / Hàng Dừng kinh doanh
      if (isOffProduct(c, n, p, stoppedSet)) {
        offCount++;
        continue;
      }

      seen.add(c);
      items.push({ c, n, u });
    }
    items.sort((a, b) => a.c.localeCompare(b.c));

    console.log(`[product_catalog] Tổng API: ${rows.length} SP → Đã lọc bỏ ${kmCount} sản phẩm KM và ${offCount} sản phẩm Bỏ/Dừng kinh doanh.`);

    if (!items.length) {
      console.warn("[product_catalog] API trả về rỗng sau khi lọc → giữ nguyên dữ liệu cũ trên Firebase.");
      return;
    }
    if (db) {
      await db.ref("product_catalog").set({ updatedAt: Date.now(), count: items.length, items });
    }
    fs.writeFileSync(path.join(DATA_DIR, "product_catalog.json"), JSON.stringify({ items }, null, 2));
    console.log(`[product_catalog] ✅ Đã lưu ${items.length} sản phẩm sạch lên Firebase /product_catalog`);
  } catch (err) {
    console.warn("[product_catalog] Lỗi:", err.message || err);
  }
}

// Chỉ tự chạy khi được gọi trực tiếp (node scripts/fetch-upharma-data.js,
// như GitHub Actions làm). Khi bị require() từ test thì chỉ export các hàm
// thuần để kiểm thử, không chạy đồng bộ thật.
if (require.main === module) {
  run().catch((error) => {
    console.error("Fetch data failed:", error);
    clearInterval(heartbeatTimer);
    process.exit(1);
  });
}

/**
 * Database rules for the site-native staff accounts feature. These nodes are
 * app-managed (same posture as the long-standing `hidden_products` config):
 * staff accounts, their count submissions and the manager's final reviews
 * are read/written by the web app without a Firebase Auth token, and page /
 * shop permissions are enforced by the Angular guard. `shop_catalog` stays
 * writable only through the Admin SDK (this script).
 */
const STAFF_RULES_NODES = {
  staff_accounts: { ".read": true, ".write": true },
  shop_catalog_index: { ".read": true, ".write": false },
  shop_catalog: { "$shopCode": { ".read": true, ".write": false } },
  count_submissions: { ".read": true, ".write": true },
  count_drafts: { ".read": true, ".write": true },
  count_final_reviews: { ".read": true, ".write": true },
  count_evaluations: { ".read": true, ".write": true },
};

/**
 * Returns the live rules with the staff nodes merged in. Only the staff
 * nodes are touched — every other rule is preserved exactly as deployed —
 * plus whether anything actually changed.
 */
function mergeStaffRules(currentRules) {
  const merged = JSON.parse(JSON.stringify(currentRules || {}));
  if (!merged.rules || typeof merged.rules !== "object") merged.rules = {};
  let changed = false;
  for (const [node, rule] of Object.entries(STAFF_RULES_NODES)) {
    if (JSON.stringify(merged.rules[node]) !== JSON.stringify(rule)) {
      merged.rules[node] = rule;
      changed = true;
    }
  }
  return { merged, changed };
}

/**
 * Deploys the staff rules nodes if the live rules do not have them yet, via
 * the RTDB rules endpoint with the sync service account's OAuth token.
 * Fail-open by design: any error is logged and the sync continues — the
 * fallback is pasting database.rules.json in the Firebase Console once.
 */
async function ensureStaffRules() {
  if (!db) return;
  try {
    const credential = db.app.options.credential;
    if (!credential || typeof credential.getAccessToken !== "function") {
      console.log("[staff-rules] No credential access token available; skipping rules check.");
      return;
    }
    const { access_token: accessToken } = await credential.getAccessToken();
    const databaseUrl = String(db.app.options.databaseURL || "").replace(/\/+$/, "");
    if (!accessToken || !databaseUrl) {
      console.log("[staff-rules] Missing access token or database URL; skipping rules check.");
      return;
    }
    const rulesUrl = `${databaseUrl}/.settings/rules.json`;
    const headers = { Authorization: `Bearer ${accessToken}` };

    const getResponse = await fetch(rulesUrl, { headers });
    if (!getResponse.ok) {
      console.warn(`[staff-rules] Cannot read current rules (HTTP ${getResponse.status}); skipping. Paste database.rules.json in the Firebase Console if the accounts page reports a rules error.`);
      return;
    }
    const currentRules = await getResponse.json();
    const { merged, changed } = mergeStaffRules(currentRules);
    if (!changed) {
      console.log("[staff-rules] Staff rules already present; nothing to deploy.");
      return;
    }
    const putResponse = await fetch(rulesUrl, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(merged),
    });
    if (!putResponse.ok) {
      console.warn(`[staff-rules] Rules update rejected (HTTP ${putResponse.status}). Paste database.rules.json in the Firebase Console if the accounts page reports a rules error.`);
      return;
    }
    console.log("[staff-rules] Deployed staff rules nodes (staff_accounts, shop_catalog, count_submissions, count_drafts, count_final_reviews, count_evaluations).");
  } catch (err) {
    console.warn("[staff-rules] Rules check failed (sync continues):", err && err.message ? err.message : err);
  }
}

module.exports = { parseHiddenShopCodes, resolveShopsToSync, DEFAULT_HIDDEN_SHOP_CODES, buildShopCatalogItems, buildStockSnapshotItems, mergeStaffRules, STAFF_RULES_NODES };

/** Mirrors parseNumericValue in src/app/inventory-utils.ts (incl. vi formats). */
function parseShopCatalogNumber(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (value === null || value === undefined) return 0;
  const text = String(value).trim();
  if (!text) return 0;
  const normalized = text
    .replace(/\s+/g, "")
    .replace(/\.(?=\d{3}(\D|$))/g, "")
    .replace(",", ".");
  const parsed = Number(normalized);
  if (Number.isFinite(parsed)) return parsed;
  const fallback = Number(text.replace(/[^\d-]/g, ""));
  return Number.isFinite(fallback) ? fallback : 0;
}

const SHOP_CATALOG_CODE_KEYS = ["ProductCode", "ProductID", "Product_ID", "MaSP", "MaSanPham", "ItemCode", "Code"];
const SHOP_CATALOG_NAME_KEYS = ["ProductName", "Product_Name", "ProductFullName", "Product_Name_Full", "TenSP", "TenSanPham", "Name", "ItemName"];
const SHOP_CATALOG_UNIT_KEYS = ["UnitOfMeasure", "UnitName", "Unit_Name", "Unit", "UnitCode", "BaseUnit", "BaseUnitName", "ProductUnit", "UOM", "DonVi", "DonViTinh", "DVT"];
const SHOP_CATALOG_QTY_KEYS = ["QuantityExist", "ExistQuantity", "Quantity", "Qty", "SL", "SoLuong", "InventoryQuantity", "StockQty", "TonKho", "RemainQty"];

/**
 * Aggregates one shop's raw inventory rows into the slim staff catalog:
 * one { c, n, u } item per product whose TOTAL stock at the shop is > 0.
 * Quantities are only used for the > 0 test and are never written out.
 */
function buildShopCatalogItems(rows) {
  const byCode = new Map();
  for (const row of rows || []) {
    const code = String(pick(row, SHOP_CATALOG_CODE_KEYS) || "").trim();
    if (!code) continue;
    const quantity = parseShopCatalogNumber(pick(row, SHOP_CATALOG_QTY_KEYS));
    const existing = byCode.get(code);
    if (existing) {
      existing.totalQuantity += quantity;
      if (!existing.u) existing.u = String(pick(row, SHOP_CATALOG_UNIT_KEYS) || "").trim();
    } else {
      byCode.set(code, {
        c: code,
        n: String(pick(row, SHOP_CATALOG_NAME_KEYS) || "").trim() || code,
        u: String(pick(row, SHOP_CATALOG_UNIT_KEYS) || "").trim(),
        totalQuantity: quantity,
      });
    }
  }
  return Array.from(byCode.values())
    .filter((item) => item.totalQuantity > 0)
    .map(({ c, n, u }) => ({ c, n, u }))
    .sort((a, b) => a.n.localeCompare(b.n, "vi", { sensitivity: "base" }));
}

/**
 * Writes /shop_catalog/<shopCode> for every synced shop plus the
 * /shop_catalog_index lookup the app uses to label staff shops.
 * A shop whose inventory fetch failed keeps its previous catalog.
 */
async function uploadShopCatalogs(db, shops, allShopsData) {
  if (!db) return;
  // SAFETY (2026-11-14): start from the previous index so shops skipped in
  // this run keep their entry instead of vanishing from the lookup.
  let previousIndex = {};
  try {
    const snap = await db.ref("shop_catalog_index").once('value');
    const val = snap.val();
    if (val && typeof val === 'object') {
      previousIndex = val;
    }
  } catch (err) {
    console.warn('[shop_catalog] Không đọc được shop_catalog_index cũ:', err.message || err);
  }
  const index = { ...previousIndex };
  for (const shop of shops || []) {
    const rows = allShopsData?.inventory?.[shop.ShopCode] || [];
    if (!rows.length) {
      console.warn(`[shop_catalog] Bỏ qua ${shop.ShopCode}: không có dữ liệu tồn kho trong lần đồng bộ này, giữ danh mục cũ.`);
      continue;
    }
    try {
      const items = buildShopCatalogItems(rows);
      if (!items.length) {
        // SAFETY (2026-11-14): inventory rows exist but no product has
        // stock > 0 — never overwrite a good catalog with an empty one.
        console.warn(`[shop_catalog] Bỏ qua ${shop.ShopCode}: có dữ liệu tồn kho nhưng không mã nào có tồn > 0, giữ danh mục cũ.`);
        continue;
      }
      const updatedAt = Date.now();
      await db.ref(`shop_catalog/${shop.ShopCode}`).set({
        shopName: shop.ShopName,
        updatedAt,
        count: items.length,
        items,
      });
      index[shop.ShopCode] = { name: shop.ShopName, count: items.length, updatedAt };
      console.log(`[shop_catalog] ${shop.ShopCode}: ${items.length} sản phẩm có tồn > 0.`);
    } catch (error) {
      console.warn(`[shop_catalog] Lỗi khi ghi danh mục ${shop.ShopCode}:`, error.message || error);
    }
  }
  if (Object.keys(index).length) {
    await db.ref("shop_catalog_index").set(index);
  }
}

const SHOP_CATALOG_PRICE_KEYS = ["Price", "Gia", "GiaBan", "SalePrice", "RetailPrice", "UnitPrice", "PriceVAT", "PriceSell"];

/**
 * Aggregates one shop's raw inventory rows into the daily stock snapshot
 * item map: { code: { q, p, n, u } } — total quantity across lots, first
 * positive unit price, name, unit. Mirrors aggregateProducts() in the
 * counting page so the frozen numbers match what the manager saw live.
 * Zero-stock codes are kept: a counted code with stock 0 must compare
 * against 0, not "unknown". Codes RTDB cannot use as keys are skipped.
 */
function buildStockSnapshotItems(rows) {
  const items = {};
  for (const row of rows || []) {
    const code = String(pick(row, SHOP_CATALOG_CODE_KEYS) || "").trim();
    if (!code || /[.$#[\]\/]/.test(code)) continue;
    const quantity = parseShopCatalogNumber(pick(row, SHOP_CATALOG_QTY_KEYS));
    const price = parseShopCatalogNumber(pick(row, SHOP_CATALOG_PRICE_KEYS));
    const existing = items[code];
    if (existing) {
      existing.q += quantity;
      if (existing.p === 0 && price > 0) existing.p = price;
      if (!existing.n) existing.n = String(pick(row, SHOP_CATALOG_NAME_KEYS) || "").trim();
      if (!existing.u) existing.u = String(pick(row, SHOP_CATALOG_UNIT_KEYS) || "").trim();
    } else {
      items[code] = {
        q: quantity,
        p: price > 0 ? price : 0,
        n: String(pick(row, SHOP_CATALOG_NAME_KEYS) || "").trim() || code,
        u: String(pick(row, SHOP_CATALOG_UNIT_KEYS) || "").trim(),
      };
    }
  }
  return items;
}

const STOCK_SNAPSHOT_KEEP_DAYS = 90;

/**
 * Daily stock snapshot for inventory-count review: one node per shop per
 * Vietnam calendar day under hidden_products/stock_snapshots/<shop>/<date>.
 * Every hourly run overwrites today's node, so it converges to the last
 * sync of the day — the count review then compares a sheet against the
 * stock of ITS counting day instead of whatever stock is current when the
 * manager opens the page days later. Shops whose inventory fetch failed
 * (carried previous data) are skipped: stamping stale rows with today's
 * date would freeze a wrong baseline. The caller guards the whole step.
 */
async function syncStockSnapshots({ db, shopResults }) {
  const dateKey = formatDateOnly(new Date());
  const cutoff = formatDateOnly(
    new Date(Date.now() - STOCK_SNAPSHOT_KEEP_DAYS * 24 * 60 * 60 * 1000),
  );
  for (const result of shopResults || []) {
    const shop = result.shop;
    if (!shop || result.carriedPrevious) continue;
    const rows = result.mappedArray || [];
    if (!rows.length) continue;
    try {
      const items = buildStockSnapshotItems(rows);
      const codes = Object.keys(items);
      if (!codes.some((code) => items[code].q > 0)) {
        console.warn(`[stock_snapshot] Bỏ qua ${shop.ShopCode}: không mã nào có tồn > 0.`);
        continue;
      }
      await db.ref(`hidden_products/stock_snapshots/${shop.ShopCode}/${dateKey}`).set({
        shopCode: shop.ShopCode,
        dateKey,
        savedAt: Date.now(),
        source: "sync",
        items,
      });
      console.log(`[stock_snapshot] ${shop.ShopCode} ${dateKey}: ${codes.length} mã.`);
      // Prune snapshots older than the keep window (keys sort by date).
      const oldSnap = await db
        .ref(`hidden_products/stock_snapshots/${shop.ShopCode}`)
        .orderByKey()
        .endAt(cutoff)
        .once('value');
      const existing = oldSnap.val() || {};
      for (const key of Object.keys(existing)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(key) && key < cutoff) {
          await db.ref(`hidden_products/stock_snapshots/${shop.ShopCode}/${key}`).remove();
          console.log(`[stock_snapshot] Đã xoá ảnh cũ ${shop.ShopCode} ${key}.`);
        }
      }
    } catch (error) {
      console.warn(`[stock_snapshot] Lỗi ${shop.ShopCode}:`, error.message || error);
    }
  }
}

function pick(obj, keys) {
  if (!obj) return "";
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) {
      return obj[key];
    }
  }
  return "";
}

function parseDateTimeValue(value) {
  if (!value) return null;
  const text = String(value).trim();
  const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  const viMatch = text.match(/^(\d{2})[/-](\d{2})[/-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);

  if (isoMatch) {
    return new Date(
      Number(isoMatch[1]),
      Number(isoMatch[2]) - 1,
      Number(isoMatch[3]),
      Number(isoMatch[4] || 0),
      Number(isoMatch[5] || 0),
      Number(isoMatch[6] || 0)
    ).getTime();
  }
  if (viMatch) {
    return new Date(
      Number(viMatch[3]),
      Number(viMatch[2]) - 1,
      Number(viMatch[1]),
      Number(viMatch[4] || 0),
      Number(viMatch[5] || 0),
      Number(viMatch[6] || 0)
    ).getTime();
  }
  const parsed = new Date(text).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function toNumber(value) {
  if (typeof value === "number") return value;
  const normalizedValue = String(value ?? "").replace(",", ".").trim();
  const num = Number(normalizedValue);
  return Number.isNaN(num) ? 0 : num;
}

function precalculateSalesSpeed(rows, shop) {
  const now = new Date();
  const completedMonthKeys = [];
  const completedMonthSessions = [];
  const vnNow = getVietnamTimeComponents(now);
  for (let offset = 2; offset >= 1; offset -= 1) {
    let monthIndex = vnNow.month - offset;
    let monthYear = vnNow.year;
    while (monthIndex < 0) {
      monthIndex += 12;
      monthYear -= 1;
    }
    const date = new Date(monthYear, monthIndex, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    completedMonthKeys.push(key);
    completedMonthSessions.push({
      key,
      sessionText: `${String(date.getMonth() + 1).padStart(2, "0")}/${date.getFullYear()}`,
      label: `${String(date.getMonth() + 1).padStart(2, "0")}/${date.getFullYear()}`,
      date
    });
  }

  const groupedRows = new Map();
  for (const row of rows) {
    const productCode = String(pick(row, ["ProductID", "ProductCode", "Product_ID", "MaSP", "MaSanPham", "ItemCode", "Code"])).trim();
    if (!productCode || productCode.toUpperCase().startsWith("Y")) {
      continue;
    }
    if (!groupedRows.has(productCode)) {
      groupedRows.set(productCode, []);
    }
    groupedRows.get(productCode).push(row);
  }

  const stableRows = [];
  const slowRows = [];

  for (const [productCode, productRows] of groupedRows.entries()) {
    const monthMap = new Map();
    for (const m of completedMonthSessions) {
      monthMap.set(m.key, {
        key: m.key,
        sessionText: m.sessionText,
        label: m.label,
        quantity: 0,
        date: m.date
      });
    }

    for (const row of productRows) {
      const parsedTime = parseDateTimeValue(pick(row, ["TimeBegin", "TimeStart", "BeginTime", "StartTime", "Date", "Ngay"]));
      let date = null;
      if (parsedTime !== null) {
        const d = new Date(parsedTime);
        date = new Date(d.getFullYear(), d.getMonth(), 1);
      } else {
        const session = String(pick(row, ["Session", "Ky", "Thang"]));
        const match = session.match(/(\d{1,2}).*?(\d{4})/);
        if (match) {
          date = new Date(Number(match[2]), Number(match[1]) - 1, 1);
        }
      }

      if (!date) continue;
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      if (monthMap.has(key)) {
        const current = monthMap.get(key);
        const qty = toNumber(pick(row, ["Quantity", "Qty", "SL", "SoLuong", "QuantitySale", "TotalQuantity", "QtySale"]));
        current.quantity += qty;
      }
    }

    const monthList = completedMonthKeys.map(key => monthMap.get(key));

    const totalQuantity = monthList.reduce((sum, m) => sum + m.quantity, 0);
    const maxMonthQuantity = Math.max(...monthList.map(m => m.quantity));

    const firstRow = productRows[0];
    const productName = String(pick(firstRow, ["ProductName", "Product_Name", "ProductFullName", "TenSP", "TenSanPham", "Name", "ItemName"])).trim();
    const unit = String(pick(firstRow, ["UnitOfMeasure", "UnitName", "Unit", "DonVi", "DonViTinh", "DVT"])) || "--";
    const quantityExist = pick(firstRow, ["QuantityExist", "ExistQuantity", "TonKho", "InventoryQuantity", "RemainQty"]);
    const quantityExistText = quantityExist === "" ? "--" : String(quantityExist);

    const isStable = monthList.every(m => m.quantity >= 4);
    if (isStable) {
      stableRows.push({
        rowKey: [shop.ShopCode, productCode].join("|"),
        shopCode: shop.ShopCode,
        productCode,
        productName,
        unit,
        quantityExistText,
        stableMonths: monthList.map(m => ({
          key: m.key,
          sessionText: m.sessionText,
          label: m.label,
          quantity: m.quantity,
          quantityText: String(m.quantity),
          date: m.date.toISOString()
        })),
        totalQuantity,
        maxMonthQuantity,
        expanded: false
      });
    }

    const hasAtLeastOneMonthBelowFour = monthList.some(m => m.quantity < 4);
    const hasAtLeastOneSale = monthList.some(m => m.quantity > 0);
    if (hasAtLeastOneMonthBelowFour && hasAtLeastOneSale) {
      slowRows.push({
        rowKey: [shop.ShopCode, productCode].join("|"),
        shopCode: shop.ShopCode,
        productCode,
        productName,
        unit,
        quantityExistText,
        slowMonths: monthList.map(m => ({
          key: m.key,
          sessionText: m.sessionText,
          label: m.label,
          quantity: m.quantity,
          quantityText: String(m.quantity),
          date: m.date.toISOString()
        })),
        totalQuantity,
        maxMonthQuantity,
        expanded: false
      });
    }
  }

  return { stableRows, slowRows };
}

function precalculateKeyProducts(rows, shop, rawData) {
  const productMap = new Map();
  for (const row of rows) {
    const sc = String(row["__shopCode"] || row["ShopCode"] || "");
    if (sc && sc !== shop.ShopCode) continue;
    const productCode = String(pick(row, ["ProductID", "ProductCode", "Product_ID", "MaSP", "MaSanPham", "ItemCode", "Code"])).trim();
    if (!productCode || productCode.toUpperCase().startsWith("Y")) continue;
    const productName = String(pick(row, ["ProductName", "Product_Name", "ProductFullName", "TenSP", "TenSanPham", "Name", "ItemName"])).trim();
    const amount = toNumber(pick(row, ["Amount", "TotalAmount", "ThanhTien", "AmountIncludingVAT"]));
    if (amount <= 0) continue;

    if (!productMap.has(productCode)) {
      productMap.set(productCode, { productCode, productName, amount: 0 });
    }
    productMap.get(productCode).amount += amount;
  }

  const sorted = Array.from(productMap.values()).sort((a, b) => b.amount - a.amount);
  
  let totalRevenue = 0;
  if (rawData && rawData.PaymentMethodInfo) {
    const { Cash, Card, VNPay, CK } = rawData.PaymentMethodInfo;
    totalRevenue = Number(Cash || 0) + Number(Card || 0) + Number(VNPay || 0) + Number(CK || 0);
  }
  
  if (totalRevenue <= 0) {
    totalRevenue = sorted.reduce((sum, p) => sum + p.amount, 0);
  }
  
  if (totalRevenue <= 0) return [];

  let cumulative = 0;
  const keyRows = [];
  for (const product of sorted) {
    cumulative += product.amount;
    keyRows.push({
      rowKey: [shop.ShopCode, product.productCode].join("|"),
      shopCode: shop.ShopCode,
      productCode: product.productCode,
      productName: product.productName,
      amount: product.amount,
      amountText: String(product.amount),
      percentOfTotal: Math.round((product.amount / totalRevenue) * 10000) / 100,
      cumulativePercent: Math.round((cumulative / totalRevenue) * 10000) / 100,
      expanded: false
    });
  }
  return keyRows;
}

function precalculateOutOfStock(salesSpeedRows, inventoryRows, transferProcessRows, productOffRows, productFollowerRows, shop) {
  // Current month in Vietnam time, computed once — the sync server runs on
  // UTC, whose month lags Vietnam for the first ~7 hours of each month.
  const vnNow = getVietnamTimeComponents();
  const currentMonthStr = `${vnNow.year}-${String(vnNow.month + 1).padStart(2, "0")}`;
  const inventoryAvailability = new Set();
  for (const row of inventoryRows || []) {
    const quantity = pick(row, ["QuantityExist", "ExistQuantity", "Quantity", "Qty", "SL", "SoLuong", "TonKho", "InventoryQuantity", "StockQty", "RemainQty"]);
    if (toNumber(quantity) <= 0) {
      continue;
    }
    const sc = String(row["__shopCode"] || row["ShopCode"] || "");
    const productName = String(pick(row, ["ProductName", "Product_Name", "ProductFullName", "Product_Name_Full", "TenSP", "TenSanPham", "Name", "ItemName"]));
    const key = [sc, productName].join("|").toLowerCase();
    if (sc && key) {
      inventoryAvailability.add(key);
    }
  }

  const plannedProductIds = new Set();
  for (const row of transferProcessRows || []) {
    const dateExceed = toNumber(pick(row, ["DateExceed", "Date_Exceed", "SoNgayVuot", "DaysExceeded"]));
    if (!Number.isFinite(dateExceed) || dateExceed > 60) {
      continue;
    }
    const productId = String(pick(row, ["ProductID", "ProductCode", "Product_ID", "MaSP", "MaSanPham", "ItemCode", "Code"])).trim();
    if (productId) {
      plannedProductIds.add(productId);
    }
  }

  const stoppedProductIds = new Set();
  for (const row of productOffRows || []) {
    const productId = String(pick(row, ["ProductID", "ProductCode", "Product_ID", "MaSP", "MaSanPham", "ItemCode", "Code"])).trim();
    if (productId) {
      stoppedProductIds.add(productId);
    }
  }
  for (const row of productFollowerRows || []) {
    const registerType = String(pick(row, ["RegisterType", "Register_Type", "LoaiDangKy", "LoaiDK"])).trim().toLowerCase();
    if (registerType !== "hàng dừng" && registerType !== "hang dung") {
      continue;
    }
    const productId = String(pick(row, ["ProductID", "ProductCode", "Product_ID", "MaSP", "MaSanPham", "ItemCode", "Code"])).trim();
    if (productId) {
      stoppedProductIds.add(productId);
    }
  }

  const outOfStockRows = [];
  const processedRows = [...(salesSpeedRows || [])];
  
  processedRows.sort((first, second) => {
    const firstProduct = String(pick(first, ["ProductName", "Product_Name", "ProductFullName", "TenSP", "TenSanPham", "Name", "ItemName"])).trim();
    const secondProduct = String(pick(second, ["ProductName", "Product_Name", "ProductFullName", "TenSP", "TenSanPham", "Name", "ItemName"])).trim();
    return firstProduct.localeCompare(secondProduct, "vi");
  });

  let index = 0;
  for (const row of processedRows) {
    const productCode = String(pick(row, ["ProductID", "ProductCode", "Product_ID", "MaSP", "MaSanPham", "ItemCode", "Code"])).trim();
    if (!productCode || productCode.toUpperCase().startsWith("Y")) {
      continue;
    }

    if (stoppedProductIds.has(productCode)) {
      continue;
    }

    const productName = String(pick(row, ["ProductName", "Product_Name", "ProductFullName", "TenSP", "TenSanPham", "Name", "ItemName"])).trim();
    const sc = shop.ShopCode;
    const invKey = [sc, productName].join("|").toLowerCase();
    if (inventoryAvailability.has(invKey)) {
      continue;
    }

    const isZeroStock = toNumber(pick(row, ["QuantityExist", "ExistQuantity", "TonKho", "InventoryQuantity", "RemainQty"])) <= 0;
    if (!isZeroStock) {
      continue;
    }

    const status = plannedProductIds.has(productCode) ? "Đã dự trù" : "Rỗng";
    const quantity = pick(row, ["QuantityExist", "ExistQuantity", "TonKho", "InventoryQuantity", "RemainQty"]);
    const quantityText = quantity === "" ? "0" : String(quantity);
    const unit = String(pick(row, ["UnitOfMeasure", "UnitName", "Unit", "DonVi", "DonViTinh", "DVT"])) || "--";
    
    const timeBegin = String(pick(row, ["TimeBegin", "TimeStart", "BeginTime", "StartTime", "Date", "Ngay"]));
    let shortageMonth = "";
    if (timeBegin) {
      const match = timeBegin.match(/^(\d{4})-(\d{2})/);
      if (match) {
        shortageMonth = `${match[1]}-${match[2]}`;
      } else {
        const viMatch = timeBegin.match(/^(\d{2})[/-](\d{2})[/-](\d{4})/);
        if (viMatch) {
          shortageMonth = `${viMatch[3]}-${viMatch[2]}`;
        }
      }
    }
    if (!shortageMonth) {
      const session = String(pick(row, ["Session", "Ky", "Thang"]));
      const match = session.match(/(\d{1,2}).*?(\d{4})/);
      if (match) {
        shortageMonth = `${match[2]}-${String(match[1]).padStart(2, "0")}`;
      }
    }

    if (shortageMonth !== currentMonthStr) {
      continue;
    }

    outOfStockRows.push({
      rowKey: [sc, productCode, String(index)].join("|"),
      shopCode: sc,
      productName,
      productCode,
      status,
      quantityText,
      shortageMonth,
      zeroStock: true,
      unit,
      searchText: [productName, productCode].join(" ").toLowerCase(),
      expanded: false
    });
    index++;
  }

  return outOfStockRows;
}

function getShopProvince(name) {
  if (!name) return "";
  const n = name.toLowerCase();
  if (n.includes("đà nẵng") || n.includes("da nang") || n.includes("đn")) return "Đà Nẵng";
  if (n.includes("khánh hòa") || n.includes("khanh hoa") || n.includes("nha trang")) return "Khánh Hòa";
  if (n.includes("gia lai") || n.includes("pleiku")) return "Gia Lai";
  if (n.includes("hồ chí minh") || n.includes("hcm") || n.includes("tphcm") || n.includes("sài gòn")) return "Hồ Chí Minh";
  if (n.includes("hà nội") || n.includes("ha noi")) return "Hà Nội";
  if (n.includes("bình định") || n.includes("binh dinh") || n.includes("quy nhơn")) return "Bình Định";
  if (n.includes("quảng nam") || n.includes("quang nam")) return "Quảng Nam";
  if (n.includes("quảng ngãi") || n.includes("quang ngai")) return "Quảng Ngãi";
  if (n.includes("thừa thiên huế") || n.includes("thua thien hue") || n.includes("huế")) return "Thừa Thiên Huế";
  if (n.includes("đắk lắk") || n.includes("dak lak") || n.includes("buôn ma thuột")) return "Đắk Lắk";
  if (n.includes("lâm đồng") || n.includes("lam dong") || n.includes("đà lạt")) return "Lâm Đồng";
  if (n.includes("cần thơ") || n.includes("can tho")) return "Cần Thơ";

  const parts = name.trim().split(/[-,-]/);
  return parts[parts.length - 1]?.trim() || name;
}

function isWarehouseStore(store) {
  if (!store) return false;
  const code = String(store.StoreCode || store.ShopCode || "").toUpperCase().trim();
  const name = String(store.StoreName || store.ShopName || "").toLowerCase().trim();
  const type = String(store.StoreType || "").toLowerCase().trim();
  if (type.includes("kho")) return true;
  if (code === "DN" || code.startsWith("KHO") || code.startsWith("K_")) return true;
  if (name.includes("kho tổng") || name.includes("kho tong") || /\bkho\b/i.test(name)) return true;
  return false;
}

async function calculateAndUploadSummaries(shops, allShopsData, db, loginData, hiddenShopCodes = new Set()) {
  console.log("\n[precalculation] Bắt đầu tính toán Hàng đã hết, Hàng lặp tốt, Hàng lặp chậm và Shops Summary...");
  
  // SAFETY (2026-11-14): previous summary counts are the fallback for any
  // node that cannot be recomputed this run, and for shops not in this run.
  let previousSummaryData = {};
  if (db) {
    try {
      const snap = await db.ref('shops_summary').once('value');
      const val = snap.val();
      if (val && val.data && typeof val.data === 'object') {
        previousSummaryData = val.data;
      }
    } catch (err) {
      console.warn('[precalculation] Không đọc được shops_summary cũ:', err);
    }
  }

  const summaryMap = {};
  
  for (const shop of shops) {
    const sc = shop.ShopCode;
    summaryMap[sc] = {
      outOfStockCount: 0,
      stableCount: 0,
      slowCount: 0,
      keyCount: 0
    };

    // SAFETY (2026-11-14): each calculated node is guarded by ITS OWN inputs.
    // An input counts as present when the fetch layer stored it for this shop
    // — fresh data, or previous data carried over after a failed/empty fetch.
    const hasInput = (res) => Boolean(allShopsData[res] && allShopsData[res][sc] !== undefined && allShopsData[res][sc] !== null);
    const canSalesSpeed = hasInput('sales_speed');
    const canOutOfStock = canSalesSpeed && hasInput('inventory') && hasInput('transfer_process') && hasInput('product_off') && hasInput('product_follower');
    const canKey = hasInput('statistics_shop');

    const salesSpeedRows = allShopsData.sales_speed[sc] || [];
    const inventoryRows = allShopsData.inventory[sc] || [];
    const transferProcessRows = allShopsData.transfer_process[sc] || [];
    const productOffRows = allShopsData.product_off[sc] || [];
    const productFollowerRows = allShopsData.product_follower[sc] || [];

    const { stableRows, slowRows } = canSalesSpeed ? precalculateSalesSpeed(salesSpeedRows, shop) : { stableRows: [], slowRows: [] };
    
    const outStockRows = canOutOfStock
      ? precalculateOutOfStock(
          salesSpeedRows,
          inventoryRows,
          transferProcessRows,
          productOffRows,
          productFollowerRows,
          shop
        )
      : [];
    const statisticsShopRows = allShopsData.statistics_shop[sc] || [];
    const statisticsShopRaw = (allShopsData.statistics_shop_raw && allShopsData.statistics_shop_raw[sc]) || null;
    const keyProductRows = canKey ? precalculateKeyProducts(statisticsShopRows, shop, statisticsShopRaw) : [];

    const previousCounts = previousSummaryData[sc] || {};
    summaryMap[sc].stableCount = canSalesSpeed ? stableRows.length : (previousCounts.stableCount || 0);
    summaryMap[sc].slowCount = canSalesSpeed ? slowRows.length : (previousCounts.slowCount || 0);
    summaryMap[sc].outOfStockCount = canOutOfStock ? outStockRows.length : (previousCounts.outOfStockCount || 0);
    summaryMap[sc].keyCount = canKey ? keyProductRows.length : (previousCounts.keyCount || 0);

    // DATA FIX (2026-10-16, tightened 2026-11-14): a calculated node is only
    // overwritten when every input IT consumes is present for this shop.
    // The old single OR over sales_speed/inventory let one healthy input push
    // empty results over good data derived from a failed one.
    if (canOutOfStock) allShopsData.out_of_stock[sc] = outStockRows;
    if (!canSalesSpeed || !canOutOfStock || !canKey) {
      console.warn(`[precalculation] SKIP một phần ${sc}: sales_speed=${canSalesSpeed}, out_of_stock=${canOutOfStock}, key=${canKey} — giữ dữ liệu cũ cho các node thiếu nguồn.`);
    }

    if (db && (canSalesSpeed || canOutOfStock || canKey)) {
      try {
        if (canSalesSpeed) await db.ref(`shops/${sc}/upharma_data/stable_consumption_calculated`).set({
          success: true,
          resource: 'stable_consumption_calculated',
          shop: { ShopCode: sc, ShopName: shop.ShopName },
          data: stableRows,
          fetchedAt: new Date().toISOString(),
        });

        if (canSalesSpeed) await db.ref(`shops/${sc}/upharma_data/slow_selling_calculated`).set({
          success: true,
          resource: 'slow_selling_calculated',
          shop: { ShopCode: sc, ShopName: shop.ShopName },
          data: slowRows,
          fetchedAt: new Date().toISOString(),
        });

        if (canOutOfStock) await db.ref(`shops/${sc}/upharma_data/out_of_stock_calculated`).set({
          success: true,
          resource: 'out_of_stock_calculated',
          shop: { ShopCode: sc, ShopName: shop.ShopName },
          data: outStockRows,
          fetchedAt: new Date().toISOString(),
        });

        if (canKey) await db.ref(`shops/${sc}/upharma_data/key_products_calculated`).set({
          success: true,
          resource: 'key_products_calculated',
          shop: { ShopCode: sc, ShopName: shop.ShopName },
          data: keyProductRows,
          fetchedAt: new Date().toISOString(),
        });
        
        console.log(`[precalculation] DONE ${sc}: Hàng đã hết (${canOutOfStock ? outStockRows.length : 'SKIP'}), Lặp tốt (${canSalesSpeed ? stableRows.length : 'SKIP'}), Lặp chậm (${canSalesSpeed ? slowRows.length : 'SKIP'}), Hàng key (${canKey ? keyProductRows.length : 'SKIP'})`);
      } catch (err) {
        console.warn(`[precalculation] Lỗi khi upload kết quả tính toán cho shop ${sc}:`, err);
      }
    }
  }

  async function generateReplenishmentSuggestionsForShops(shops, allShopsData, db, loginData) {
      if (!db) {
        console.log("[replenishment_suggestions] Không có Firebase Admin — bỏ qua tạo cache dự trù.");
        return;
      }

      console.log("\n[replenishment_suggestions] Đang tính gợi ý từ các shop lân cận và kho tổng...");
      const productsByShop = new Map();
      const allProductCodes = new Set();

      for (const shop of shops) {
        if (!Object.prototype.hasOwnProperty.call(allShopsData.out_of_stock, shop.ShopCode)) continue;
        const rows = allShopsData.out_of_stock?.[shop.ShopCode] || [];
        const products = new Map();
        for (const row of rows) {
          const productCode = String(row.productCode || row.ProductCode || row.ProductID || "").trim();
          if (!productCode) continue;
          products.set(productCode, {
            productCode,
            productName: String(row.productName || row.ProductName || "").trim(),
            unit: String(row.unit || row.Unit || "Hộp").trim() || "Hộp",
          });
          allProductCodes.add(productCode);
        }
        productsByShop.set(shop.ShopCode, products);
      }

      const uniqueCodes = [...allProductCodes];
      if (uniqueCodes.length === 0) {
        console.log("[replenishment_suggestions] Không có sản phẩm tồn bằng 0.");
      }

      const stockByProduct = new Map();
      let apiFailureCount = 0;
      let fallbackCount = 0;
      let unavailableCount = 0;
      const mapStockRows = (rows) => rows
        .map((row) => ({
          StoreCode: String(row.StoreCode || row.ShopCode || "").trim(),
          StoreName: String(row.StoreName || row.ShopName || "").trim(),
          StoreType: String(row.StoreType || "").trim(),
          Quantity: toNumber(row.QuantityExist ?? row.Quantity ?? 0),
          QuantityAVG: toNumber(row.QuantityAVG ?? row.AVGQuantity ?? 0),
          UnitOfMeasure: String(row.UnitOfMeasure || row.Unit || "Hộp").trim() || "Hộp",
        }))
        .filter((row) => row.StoreCode && (row.Quantity > 0 || row.QuantityAVG > 0));
      const stockResults = await mapWithConcurrency(uniqueCodes, 6, async (productCode) => {
        try {
          const response = await requestUpharma("/Report/GetExistProductLst", {
            Token: loginData.Token,
            uPharmaID: String(loginData.UserInfo.uPharmaID),
            ProductID: productCode,
          });
          if (
            (response?.RespCode !== undefined && response.RespCode !== 0) ||
            (response?.data?.RespCode !== undefined && response.data.RespCode !== 0)
          ) {
            throw new Error(response?.RespText || response?.data?.RespText || "Upharma trả về lỗi khi lấy tồn kho.");
          }
          const stores = mapStockRows(extractArray(response));
          try {
            await db.ref(`replenishment_stock_cache/${sanitizeFirebaseKey(productCode)}`).set({
              productID: sanitizeFirebaseKey(productCode),
              shops: stores,
              updatedAt: Date.now(),
            });
          } catch (cacheError) {
            console.warn(
              `[replenishment_suggestions] Không lưu được cache tồn kho mới ${productCode}: ${cacheError.message}`
            );
          }
          return { productCode, stores, source: "api", cacheUpdatedAt: null };
        } catch (error) {
          apiFailureCount++;
          try {
            let cachedSnapshot = await db
              .ref(`replenishment_stock_cache/${sanitizeFirebaseKey(productCode)}`)
              .once("value");
            let cached = cachedSnapshot.val();
            if (!cached || !Array.isArray(cached.shops)) {
              cachedSnapshot = await db
                .ref(`national_inventory_cache/${sanitizeFirebaseKey(productCode)}`)
                .once("value");
              cached = cachedSnapshot.val();
            }
            if (cached && Array.isArray(cached.shops)) {
              fallbackCount++;
              console.warn(
                `[replenishment_suggestions] Dùng cache tồn kho cho ${productCode} do API lỗi (${error.message}); cache cập nhật ${cached.updatedAt || "không rõ thời điểm"}.`
              );
              return {
                productCode,
                stores: mapStockRows(cached.shops),
                source: "firebase_cache",
                cacheUpdatedAt: Number(cached.updatedAt) || null,
              };
            }
          } catch (cacheError) {
            console.warn(
              `[replenishment_suggestions] Không đọc được cache tồn kho ${productCode}: ${cacheError.message}`
            );
          }

          unavailableCount++;
          console.warn(
            `[replenishment_suggestions] Không có dữ liệu tồn kho cho ${productCode}; giữ mã trong báo cáo nhưng không đề xuất nguồn.`
          );
          return { productCode, stores: [], source: "unavailable", cacheUpdatedAt: null };
        }
      });

      for (const result of stockResults) {
        stockByProduct.set(result.productCode, result);
      }

      const updatedAt = Date.now();
      let uploadedCount = 0;
      const currentVietnamMonth = getVietnamTimeComponents();
      const completedMonths = new Set([2, 1].map((offset) => {
        const date = new Date(currentVietnamMonth.year, currentVietnamMonth.month - offset, 1);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      }));
      const recentSalesTotals = new Map();
      for (const [shopCode, rows] of Object.entries(allShopsData.sales_speed || {})) {
        for (const row of rows || []) {
          const productCode = String(row.ProductID || row.ProductCode || row.Product_ID || row.ItemCode || row.Code || "").trim().toUpperCase();
          if (!productCode) continue;

          const dateValue = pick(row, ["TimeBegin", "TimeStart", "BeginTime", "StartTime", "Date", "Ngay"]);
          const timestamp = parseDateTimeValue(dateValue);
          let monthKey = "";
          if (timestamp !== null) {
            const date = new Date(timestamp);
            monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
          } else {
            const session = String(pick(row, ["Session", "Ky", "Thang"]));
            const match = session.match(/(\d{1,2})\D+(\d{4})/);
            if (match) monthKey = `${match[2]}-${String(match[1]).padStart(2, "0")}`;
          }
          if (!completedMonths.has(monthKey)) continue;

          const key = `${shopCode}|${productCode}`;
          const quantity = toNumber(pick(row, [
            "Quantity", "Qty", "SL", "SoLuong", "QuantitySale", "TotalQuantity", "QtySale",
          ]));
          recentSalesTotals.set(key, (recentSalesTotals.get(key) || 0) + quantity);
        }
      }
      const getRecentMonthlySales = (shopCode, productCode) =>
        (recentSalesTotals.get(`${shopCode}|${productCode.toUpperCase()}`) || 0) / 2;

      for (const destination of shops) {
        if (!Object.prototype.hasOwnProperty.call(allShopsData.out_of_stock, destination.ShopCode)) continue;
        const plans = [];
        const destinationProvince = getShopProvince(destination.ShopName);
        const products = productsByShop.get(destination.ShopCode) || new Map();

        for (const product of products.values()) {
          const stockResult = stockByProduct.get(product.productCode) || {
            stores: [],
            source: "unavailable",
            cacheUpdatedAt: null,
          };
          const stores = stockResult.stores;
          const destinationStock = stores.find((store) => store.StoreCode === destination.ShopCode);
          const monthlySales = toNumber(destinationStock?.QuantityAVG) ||
            getRecentMonthlySales(destination.ShopCode, product.productCode);
          const targetQuantity = Math.ceil(monthlySales);
          const candidates = stores
            .filter((store) => {
              const sourceProvince = getShopProvince(store.StoreName);
              const sourceMonthlySales = toNumber(store.QuantityAVG) ||
                getRecentMonthlySales(store.StoreCode, product.productCode);
              return (
                !isWarehouseStore(store) &&
                store.StoreCode !== destination.ShopCode &&
                !hiddenShopCodes.has(store.StoreCode) &&
                destinationProvince !== "" &&
                sourceMonthlySales > 0 &&
                store.Quantity > sourceMonthlySales * 2 &&
                Math.floor(store.Quantity - sourceMonthlySales * 2) >= 1
              );
            })
            .map((store) => {
              const sourceMonthlySales = toNumber(store.QuantityAVG) ||
                getRecentMonthlySales(store.StoreCode, product.productCode);
              return {
                ...store,
                sourceMonthlySales,
                availableQuantity: Math.floor(store.Quantity - sourceMonthlySales * 2),
                isSameProvince: getShopProvince(store.StoreName) === destinationProvince,
              };
            })
            .sort((first, second) =>
              Number(second.isSameProvince) - Number(first.isSameProvince) ||
              second.Quantity - first.Quantity ||
              first.StoreCode.localeCompare(second.StoreCode)
            )
            .slice(0, 5);

          let sources = [];
          let remainingNeed = targetQuantity;
          if (monthlySales > 0 && candidates.length > 0) {
            for (const [index, store] of candidates.entries()) {
              if (remainingNeed <= 0) break;
              const suggestedQuantity = Math.min(remainingNeed, store.availableQuantity);
              remainingNeed -= suggestedQuantity;
              sources.push({
                shopCode: store.StoreCode,
                shopName: store.StoreName,
                stockQuantity: store.Quantity,
                monthlySales: store.sourceMonthlySales,
                reserveQuantity: store.sourceMonthlySales * 2,
                availableQuantity: store.availableQuantity,
                suggestedQuantity,
                isWarehouse: false,
                isSameProvince: store.isSameProvince,
                rank: index + 1,
              });
            }
          } else if (monthlySales > 0) {
            const warehouse = stores
              .filter((store) => isWarehouseStore(store) && store.Quantity > 0)
              .sort((first, second) => second.Quantity - first.Quantity)[0];
            if (warehouse) {
              const availableQuantity = Math.floor(warehouse.Quantity);
              sources = [{
                shopCode: warehouse.StoreCode,
                shopName: warehouse.StoreName || "Kho tổng",
                stockQuantity: warehouse.Quantity,
                monthlySales: toNumber(warehouse.QuantityAVG),
                reserveQuantity: 0,
                availableQuantity,
                suggestedQuantity: Math.min(targetQuantity, availableQuantity),
                isWarehouse: true,
                isSameProvince: false,
                rank: 1,
              }];
            }
          }

          plans.push({
            productCode: product.productCode,
            productName: product.productName || destinationStock?.ProductName || "",
            unit: product.unit || destinationStock?.UnitOfMeasure || "Hộp",
            destinationQuantity: toNumber(destinationStock?.Quantity),
            monthlySales,
            targetQuantity,
            stockDataSource: stockResult.source,
            stockCacheUpdatedAt: stockResult.cacheUpdatedAt,
            sources,
          });
        }

        plans.sort((first, second) =>
          Number(second.sources.length > 0) - Number(first.sources.length > 0) ||
          second.monthlySales - first.monthlySales ||
          first.productName.localeCompare(second.productName, "vi")
        );

        try {
          await db.ref(`shops/${sanitizeFirebaseKey(destination.ShopCode)}/upharma_data/replenishment_suggestions_calculated`).set({
            success: true,
            resource: "replenishment_suggestions",
            shopCode: destination.ShopCode,
            shopName: destination.ShopName,
            productCount: plans.length,
            stockDataSummary: {
              apiFailureCount,
              fallbackCount,
              unavailableCount,
              dataComplete: unavailableCount === 0,
            },
            plans,
            updatedAt,
          });
          uploadedCount++;
          console.log(
            `[replenishment_suggestions] DONE ${destination.ShopCode}: ${plans.length} mã (${fallbackCount} cache dự phòng, ${unavailableCount} thiếu dữ liệu).`
          );
        } catch (error) {
          console.warn(`[replenishment_suggestions] Không lưu được cache ${destination.ShopCode}: ${error.message}`);
        }
      }

      console.log(
        `[replenishment_suggestions] Đã cập nhật ${uploadedCount}/${shops.length} shop lên Firebase (${apiFailureCount} lỗi API, ${fallbackCount} dùng cache, ${unavailableCount} không có dữ liệu).`
      );
  }

  // SAFETY (2026-11-14): shops not part of this run (e.g. hidden) keep their
  // previous summary counts instead of vanishing from the replaced node.
  for (const [code, counts] of Object.entries(previousSummaryData)) {
    if (!Object.prototype.hasOwnProperty.call(summaryMap, code)) {
      summaryMap[code] = counts;
    }
  }

  await generateReplenishmentSuggestionsForShops(shops, allShopsData, db, loginData);

  if (db) {
    try {
      await db.ref(`shops_summary`).set({
        success: true,
        resource: 'shops_summary',
        data: summaryMap,
        fetchedAt: new Date().toISOString()
      });
      console.log("[precalculation] DONE upload shops_summary lên Firebase RTDB!");
    } catch (err) {
      console.warn("[precalculation] Lỗi khi upload shops_summary:", err);
    }
  }
}
