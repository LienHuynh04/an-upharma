import { CommonModule } from "@angular/common";
import { Component, HostListener, OnInit } from "@angular/core";
import { FormsModule } from "@angular/forms";
import {
  parseDateRanges,
  PromoProgram,
  PromoWorkbook,
} from "../promo-gifts/promo-gifts.component";
import { POS_HS_COEFFICIENTS } from "./pos-hs-data";

/**
 * Trang POS bán hàng (TEST) — mô phỏng màn hình bán hàng thật của UPharma
 * (ảnh user gửi 05/12): giỏ hàng bên trái, danh mục sản phẩm bên phải,
 * panel "Khuyến mại" trượt từ phải sang và nút THANH TOÁN (F9) có badge quà.
 *
 * Dữ liệu THẬT, không phải mock:
 *  - Danh mục + tồn kho: node inventory trên Firebase của từng nhà
 *    (gộp các lô theo mã — tồn = tổng Quantity, giá = UnitPrice cao nhất).
 *  - Hệ số HS: bảng POS_HS_COEFFICIENTS trích từ file CTKM của user
 *    (mã không có trong bảng = HS 0).
 *  - Khuyến mãi: đọc cùng dữ liệu localStorage với trang Quà khuyến mãi
 *    (upharma_promo_gifts_v2) và lọc theo ĐÚNG logic bậc tiền của POS:
 *    tích lũy mọi bậc <= số tiền, bậc HS tính trên tiền hàng hệ số
 *    (tiền hàng hệ số = Σ tiền dòng x hệ số của dòng đó), chỉ tính
 *    chương trình đang chạy HÔM NAY và tôn trọng hết-quà/ngày riêng
 *    của từng dòng quà như trang quản lí đã đánh dấu.
 * Đơn ở trang này chỉ để test — không lưu, không gửi đi đâu.
 */

const DB_URL = "https://an-upharma-default-rtdb.firebaseio.com";
const PROMO_STORAGE_KEY = "upharma_promo_gifts_v2";
const POS_SHOP_CODES = ["SHOP0025", "SHOP0097", "SHOP0144"];

interface PosProduct {
  code: string;
  name: string;
  unit: string;
  price: number;
  stock: number;
  hs: number;
}

interface CartLine {
  product: PosProduct;
  qty: number;
}

interface PosGift {
  title: string;
  sub: string;
}

interface TierInfo {
  thresholdIdx: number;
  codeIdx: number;
  nameIdx: number;
  unitIdx: number;
  qtyIdx: number;
  formIdx: number;
  basis: "order" | "hs";
}

interface TierLine {
  rowIndex: number;
  code: string;
  name: string;
  unit: string;
  qty: number;
  form: string;
}

interface Tier {
  threshold: number;
  lines: TierLine[];
}

function localISO(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function cellNum(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string") {
    const n = Number(v.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function tierInfo(p: PromoProgram): TierInfo | null {
  const h = p.headers.map((x) => String(x).toLowerCase());
  const thresholdIdx = h.findIndex((x) => /giá trị.*từ/.test(x));
  if (thresholdIdx < 0) return null;
  const find = (re: RegExp) => h.findIndex((x) => re.test(x));
  return {
    thresholdIdx,
    basis: /hs1|hệ số/.test(h[thresholdIdx]) ? "hs" : "order",
    codeIdx: find(/mã hàng/),
    nameIdx: find(/tên sản phẩm/),
    unitIdx: find(/^đvt/),
    qtyIdx: find(/^sl/),
    formIdx: find(/hình thức/),
  };
}

function buildTiers(p: PromoProgram, t: TierInfo): Tier[] {
  const tiers: Tier[] = [];
  p.rows.forEach((row, i) => {
    const th = cellNum(row[t.thresholdIdx]);
    if (th > 0) tiers.push({ threshold: th, lines: [] });
    if (!tiers.length) return;
    const name = t.nameIdx >= 0 ? String(row[t.nameIdx] ?? "").trim() : "";
    const code = t.codeIdx >= 0 ? String(row[t.codeIdx] ?? "").trim() : "";
    if (!name && !code) return;
    tiers[tiers.length - 1].lines.push({
      rowIndex: i,
      code,
      name,
      unit: t.unitIdx >= 0 ? String(row[t.unitIdx] ?? "").trim() : "",
      qty: t.qtyIdx >= 0 ? cellNum(row[t.qtyIdx]) || 1 : 1,
      form: t.formIdx >= 0 ? String(row[t.formIdx] ?? "") : "",
    });
  });
  return tiers;
}

function programActiveOn(
  p: PromoProgram,
  book: PromoWorkbook,
  dateISO: string,
): boolean {
  const ranges = p.periods?.length
    ? p.periods
    : parseDateRanges(book.period ?? "");
  if (!ranges.length) return true;
  return ranges.some((r) => r.from <= dateISO && dateISO <= r.to);
}

function rowCountsOn(p: PromoProgram, idx: number, dateISO: string): boolean {
  const m = p.rowMeta?.[idx];
  if (!m) return true;
  if (m.out) return false;
  if (m.from && dateISO < m.from) return false;
  if (m.to && dateISO > m.to) return false;
  return true;
}

function campaignTag(book: PromoWorkbook, shopCode: string): string {
  const m = /(\d{1,2})\/(\d{1,2})/.exec(book.period ?? "");
  const month = m ? Number(m[2]) : new Date().getMonth() + 1;
  const num = String(shopCode).replace(/\D/g, "").replace(/^0+/, "");
  return `CTKM T${month} NT${num || "?"}`;
}

@Component({
  selector: "app-pos",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
      <div class="btn-group" role="group" aria-label="Chọn nhà thuốc">
        <button
          *ngFor="let s of shops"
          type="button"
          class="btn btn-sm"
          [class.btn-primary]="s.code === selectedShop"
          [class.btn-outline-primary]="s.code !== selectedShop"
          (click)="selectShop(s.code)"
        >
          {{ s.label }}
        </button>
      </div>
      <span class="small text-secondary" *ngIf="cashierName">
        Thu ngân: <b>{{ cashierName }}</b>
      </span>
      <span class="badge bg-info text-dark" *ngIf="products.length">
        {{ products.length }} sản phẩm · tồn kho thật từ Firebase
      </span>
      <span class="small text-secondary">
        Khuyến mãi lấy từ dữ liệu trang Quà khuyến mãi của nhà đang chọn.
      </span>
    </div>

    <div class="table-loading-bar mb-2" *ngIf="loading">
      <div class="table-loading-bar-fill is-loading"></div>
    </div>
    <div class="alert alert-danger py-2" *ngIf="loadError">
      {{ loadError }}
      <button
        type="button"
        class="btn btn-sm btn-outline-danger ms-2"
        (click)="reload()"
      >
        Tải lại
      </button>
    </div>

    <div class="row g-3 align-items-start">
      <!-- GIỎ HÀNG -->
      <div class="col-lg-5">
        <div class="card pos-cart-card">
          <div
            class="card-header d-flex justify-content-between align-items-center"
          >
            <b>🛒 Giỏ hàng</b>
            <span class="small text-secondary" *ngIf="cart.length">
              {{ cart.length }} dòng · {{ totalQty }} sản phẩm
            </span>
          </div>
          <div class="card-body">
            <div *ngIf="!cart.length" class="text-center text-secondary py-4">
              <div style="font-size: 2rem">🛒</div>
              <div class="fw-semibold mt-1 text-body">Giỏ hàng đang trống</div>
              <div class="small">
                Bấm vào sản phẩm ở danh mục bên phải để thêm vào giỏ
              </div>
            </div>

            <div
              class="pos-line d-flex gap-2 align-items-center"
              *ngFor="let l of cart"
            >
              <div class="flex-grow-1">
                <div class="fw-semibold">{{ l.product.name }}</div>
                <div class="small text-secondary">
                  {{ l.product.code }} · {{ fmtMoney(l.product.price) }}/{{
                    l.product.unit
                  }}
                  <span
                    class="badge"
                    [ngClass]="hsBadgeClass(l.product.hs)"
                    >{{ hsLabel(l.product.hs) }}</span
                  >
                </div>
              </div>
              <div class="d-flex align-items-center gap-1">
                <button
                  type="button"
                  class="btn btn-sm btn-outline-secondary py-0 px-2"
                  (click)="changeQty(l, -1)"
                >
                  −
                </button>
                <input
                  type="number"
                  class="form-control form-control-sm pos-qty-input"
                  [ngModel]="l.qty"
                  (ngModelChange)="setQty(l, $event)"
                  min="1"
                  [max]="l.product.stock"
                />
                <button
                  type="button"
                  class="btn btn-sm btn-outline-secondary py-0 px-2"
                  (click)="changeQty(l, 1)"
                >
                  +
                </button>
              </div>
              <div class="text-end pos-line-total">
                {{ fmtMoney(l.product.price * l.qty) }}
              </div>
              <button
                type="button"
                class="btn btn-sm btn-outline-danger py-0 px-1"
                title="Xoá dòng này"
                (click)="removeLine(l)"
              >
                ✕
              </button>
            </div>

            <ng-container *ngIf="cart.length">
              <hr />
              <div class="d-flex justify-content-between">
                <span>Tổng tiền đơn:</span><b>{{ fmtMoney(cartTotal) }}</b>
              </div>
              <div class="d-flex justify-content-between">
                <span>Tiền hàng hệ số (HS):</span
                ><b>{{ fmtMoney(hsAmount) }}</b>
              </div>
              <div class="small text-secondary">
                Hàng hệ số chiếm {{ hsPct }}% tổng đơn — các bậc khuyến mãi
                HS tính trên số tiền hàng hệ số này (tiền dòng x hệ số của
                sản phẩm).
              </div>
            </ng-container>

            <div class="d-flex gap-2 mt-3">
              <button
                type="button"
                class="btn btn-warning position-relative px-3"
                title="Xem khuyến mại áp dụng cho giỏ này"
                [disabled]="!giftCount && !simVouchers.length"
                (click)="panelOpen = true"
              >
                🎁
                <span
                  class="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger"
                  *ngIf="giftCount"
                >
                  {{ giftCount }}
                </span>
              </button>
              <button
                type="button"
                class="btn btn-success flex-grow-1 fw-bold pos-pay-btn"
                [disabled]="!cart.length"
                (click)="payOpen = true"
              >
                THANH TOÁN (F9) — {{ fmtMoney(cartTotal) }}
              </button>
            </div>
            <div class="small text-secondary mt-2" *ngIf="!promoBook">
              Nhà này chưa có dữ liệu khuyến mãi — import file CTKM ở trang
              Quà khuyến mãi trước thì giỏ mới lọc được quà.
            </div>
          </div>
        </div>
      </div>

      <!-- DANH MỤC SẢN PHẨM -->
      <div class="col-lg-7">
        <div class="card">
          <div class="card-header d-flex flex-wrap gap-2 align-items-center">
            <b class="me-auto">Danh mục sản phẩm</b>
            <input
              class="form-control form-control-sm pos-search"
              placeholder="🔎 Quét mã / tìm sản phẩm..."
              [(ngModel)]="query"
              (ngModelChange)="applySearch()"
            />
          </div>
          <div class="card-body">
            <div class="pos-grid">
              <button
                type="button"
                class="pos-item"
                *ngFor="let p of visibleProducts"
                [disabled]="!p.stock"
                (click)="addToCart(p)"
              >
                <span
                  class="badge pos-item-hs"
                  [ngClass]="hsBadgeClass(p.hs)"
                  >{{ hsLabel(p.hs) }}</span
                >
                <span class="pos-item-thumb">💊</span>
                <span class="pos-item-name">{{ p.name }}</span>
                <span class="pos-item-code">{{ p.code }}</span>
                <span class="pos-item-price">
                  {{ fmtMoney(p.price)
                  }}<span class="pos-item-unit"> /{{ p.unit }}</span>
                </span>
                <span
                  class="pos-item-stock"
                  [class.pos-out]="!p.stock"
                >
                  {{ p.stock ? "Tồn: " + p.stock : "Hết hàng" }}
                </span>
              </button>
            </div>
            <div
              class="text-secondary small mt-2"
              *ngIf="products.length && totalMatches"
            >
              Hiện {{ visibleProducts.length }} / {{ totalMatches }} sản
              phẩm khớp.
            </div>
            <button
              type="button"
              class="btn btn-outline-primary btn-sm mt-2"
              *ngIf="totalMatches > visibleProducts.length"
              (click)="showMore()"
            >
              Xem thêm sản phẩm
            </button>
            <div
              class="text-secondary"
              *ngIf="!loading && products.length && !totalMatches"
            >
              Không có sản phẩm nào khớp "{{ query }}".
            </div>
            <div class="text-secondary" *ngIf="!loading && !products.length">
              Chưa tải được danh mục — xem lỗi ở trên nếu có.
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- PANEL KHUYẾN MẠI (trượt từ phải, như POS thật) -->
    <div
      class="pos-panel-backdrop"
      *ngIf="panelOpen"
      (click)="panelOpen = false"
    ></div>
    <div class="pos-panel" *ngIf="panelOpen">
      <div class="d-flex justify-content-between align-items-center mb-2">
        <h5 class="text-success m-0">Khuyến mại</h5>
        <button
          type="button"
          class="btn btn-sm btn-outline-secondary"
          (click)="panelOpen = false"
        >
          ✕
        </button>
      </div>
      <div class="pos-panel-item" *ngFor="let g of simGifts">
        <div class="fw-bold">{{ g.title }}</div>
        <div class="pos-panel-sub">{{ g.sub }}</div>
      </div>
      <div class="alert alert-success py-2 mt-2" *ngIf="simVouchers.length">
        🎟 Voucher đạt được: {{ simVouchers.join("; ") }}
      </div>
      <div
        class="text-secondary"
        *ngIf="!simGifts.length && !simVouchers.length"
      >
        Giỏ hiện tại chưa đạt bậc khuyến mãi nào.
      </div>
    </div>

    <!-- MODAL THANH TOÁN (đơn test) -->
    <div class="pos-pay-backdrop" *ngIf="payOpen">
      <div class="card pos-pay-card">
        <div
          class="card-header d-flex justify-content-between align-items-center"
        >
          <b>🧾 Đơn test — {{ shopLabel(selectedShop) }}</b>
          <button
            type="button"
            class="btn btn-sm btn-outline-secondary"
            (click)="payOpen = false"
          >
            ✕
          </button>
        </div>
        <div class="card-body">
          <table class="table table-sm align-middle mb-2">
            <tbody>
              <tr *ngFor="let l of cart">
                <td>
                  {{ l.product.name }}
                  <div class="small text-secondary">
                    {{ l.product.code }} · {{ fmtMoney(l.product.price) }}/{{
                      l.product.unit
                    }}
                  </div>
                </td>
                <td class="text-end" style="width: 70px">x{{ l.qty }}</td>
                <td class="text-end fw-semibold" style="width: 120px">
                  {{ fmtMoney(l.product.price * l.qty) }}
                </td>
              </tr>
            </tbody>
          </table>
          <div class="d-flex justify-content-between">
            <span>Tổng tiền đơn:</span><b>{{ fmtMoney(cartTotal) }}</b>
          </div>
          <div class="d-flex justify-content-between">
            <span>Tiền hàng hệ số (HS):</span><b>{{ fmtMoney(hsAmount) }}</b>
          </div>
          <div class="mt-2" *ngIf="simGifts.length">
            <div class="fw-semibold text-success">
              🎁 Quà khuyến mại ({{ giftCount }}):
            </div>
            <div class="small" *ngFor="let g of simGifts">
              {{ g.title }}<br /><span class="text-secondary">{{ g.sub }}</span>
            </div>
          </div>
          <div class="alert alert-warning py-2 small mt-3 mb-0">
            Đây là đơn TEST trên trang demo — không lưu, không gửi đi đâu
            cả.
          </div>
        </div>
        <div class="card-footer d-flex gap-2 justify-content-end">
          <button
            type="button"
            class="btn btn-outline-secondary"
            (click)="payOpen = false"
          >
            Đóng
          </button>
          <button type="button" class="btn btn-success" (click)="newOrder()">
            ✔ Xong — tạo đơn mới
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [
    `
      .pos-cart-card {
        position: sticky;
        top: 12px;
      }
      .pos-line {
        padding: 8px 0;
        border-bottom: 1px dashed rgba(127, 127, 127, 0.35);
      }
      .pos-qty-input {
        width: 64px;
        text-align: center;
      }
      .pos-line-total {
        min-width: 92px;
        font-weight: 700;
      }
      .pos-pay-btn {
        font-size: 1.05rem;
        padding: 10px;
      }
      .pos-search {
        max-width: 320px;
      }
      .pos-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
        gap: 10px;
      }
      .pos-item {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
        text-align: left;
        padding: 10px;
        border-radius: 10px;
        background: #fff;
        border: 1px solid #dee2e6;
        color: #1c2733;
        transition: all 0.12s ease;
      }
      .pos-item:hover:not(:disabled) {
        border-color: #0d6efd;
        transform: translateY(-1px);
        box-shadow: 0 3px 8px rgba(0, 0, 0, 0.18);
      }
      .pos-item:disabled {
        opacity: 0.65;
        cursor: not-allowed;
      }
      :host-context([data-bs-theme="dark"]) .pos-item {
        background: #1c2c4b;
        border-color: rgba(255, 255, 255, 0.14);
        color: #e8edf5;
      }
      .pos-item-hs {
        position: absolute;
        top: 8px;
        left: 8px;
      }
      .pos-hs-15 {
        background: #e8590c;
        color: #fff;
      }
      .pos-item-thumb {
        font-size: 30px;
        align-self: center;
        padding: 12px 0 2px;
      }
      .pos-item-name {
        font-weight: 600;
        font-size: 0.9rem;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        min-height: 2.5em;
      }
      .pos-item-code {
        opacity: 0.65;
        font-size: 0.82rem;
      }
      .pos-item-price {
        font-weight: 700;
        color: #0d6efd;
      }
      :host-context([data-bs-theme="dark"]) .pos-item-price {
        color: #6ea8fe;
      }
      .pos-item-unit {
        opacity: 0.65;
        font-weight: 400;
      }
      .pos-item-stock {
        font-size: 0.82rem;
        opacity: 0.75;
      }
      .pos-item-stock.pos-out {
        color: #dc3545;
        opacity: 1;
        font-weight: 600;
      }
      .pos-panel-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.35);
        z-index: 2040;
      }
      .pos-panel {
        position: fixed;
        top: 0;
        right: 0;
        height: 100dvh;
        width: min(480px, 92vw);
        background: #f4f6fb;
        color: #1c2733;
        z-index: 2050;
        padding: 16px;
        overflow-y: auto;
        box-shadow: -6px 0 24px rgba(0, 0, 0, 0.3);
      }
      :host-context([data-bs-theme="dark"]) .pos-panel {
        background: #131f38;
        color: #e8edf5;
      }
      .pos-panel-item {
        background: #fff;
        border: 1px solid #dee2e6;
        border-radius: 10px;
        padding: 10px 12px;
        margin-bottom: 8px;
      }
      :host-context([data-bs-theme="dark"]) .pos-panel-item {
        background: #1c2c4b;
        border-color: rgba(255, 255, 255, 0.14);
      }
      .pos-panel-sub {
        opacity: 0.75;
        font-size: 0.88rem;
      }
      .pos-pay-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.5);
        z-index: 2060;
        display: flex;
        align-items: flex-start;
        justify-content: center;
        padding: 24px 12px;
        overflow-y: auto;
      }
      .pos-pay-card {
        width: min(640px, 96vw);
      }
    `,
  ],
})
export class PosComponent implements OnInit {
  shops: { code: string; label: string }[] = [];
  selectedShop = "SHOP0025";
  cashierName = "";
  loading = false;
  loadError = "";
  products: PosProduct[] = [];
  query = "";
  visibleProducts: PosProduct[] = [];
  totalMatches = 0;
  private pageSize = 60;
  cart: CartLine[] = [];
  totalQty = 0;
  cartTotal = 0;
  hsAmount = 0;
  hsPct = 0;
  simGifts: PosGift[] = [];
  simVouchers: string[] = [];
  giftCount = 0;
  promoBook: PromoWorkbook | null = null;
  panelOpen = false;
  payOpen = false;

  ngOnInit(): void {
    let sessionShops: { ShopCode?: string }[] = [];
    try {
      const raw = localStorage.getItem("upharma_session");
      if (raw) {
        const parsed = JSON.parse(raw);
        sessionShops = parsed?.session?.UserInfo?.ShopLst ?? [];
        this.cashierName = parsed?.session?.UserInfo?.FullName ?? "";
      }
    } catch {
      /* phiên đọc không được thì dùng mặc định 3 nhà */
    }
    const codes = sessionShops
      .map((s) => String(s.ShopCode ?? ""))
      .filter((c) => POS_SHOP_CODES.includes(c));
    const list = codes.length ? codes : [...POS_SHOP_CODES];
    this.shops = list.map((code) => ({ code, label: this.shopLabel(code) }));
    this.selectedShop = list.includes("SHOP0025") ? "SHOP0025" : list[0];
    void this.loadShop();
  }

  shopLabel(code: string): string {
    const num = String(code).replace(/\D/g, "").replace(/^0+/, "");
    return `NT${num || "?"}`;
  }

  fmtMoney(v: number): string {
    return `${Math.round(v).toLocaleString("vi-VN")}đ`;
  }

  hsLabel(hs: number): string {
    return hs > 0 ? `HS ${hs}` : "HS 0";
  }

  hsBadgeClass(hs: number): string {
    if (hs >= 1.5) return "pos-hs-15";
    if (hs >= 1) return "bg-success text-white";
    return "bg-secondary text-white";
  }

  selectShop(code: string): void {
    if (code === this.selectedShop) return;
    this.selectedShop = code;
    this.cart = [];
    this.query = "";
    this.pageSize = 60;
    this.panelOpen = false;
    this.payOpen = false;
    void this.loadShop();
  }

  reload(): void {
    void this.loadShop();
  }

  private async loadShop(): Promise<void> {
    this.loadPromo();
    await this.loadCatalog();
    this.refreshCart();
  }

  private loadPromo(): void {
    this.promoBook = null;
    try {
      const raw = localStorage.getItem(PROMO_STORAGE_KEY);
      if (raw) {
        const books = JSON.parse(raw);
        this.promoBook = books?.[this.selectedShop] ?? null;
      }
    } catch {
      this.promoBook = null;
    }
  }

  /** Tồn kho thật của nhà đang chọn: gộp các lô theo mã sản phẩm. */
  private async loadCatalog(): Promise<void> {
    this.loading = true;
    this.loadError = "";
    try {
      const res = await fetch(
        `${DB_URL}/shops/${this.selectedShop}/upharma_data/inventory.json`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const node = await res.json();
      const rows: Record<string, unknown>[] = Array.isArray(node?.data)
        ? node.data
        : [];
      const byCode = new Map<string, PosProduct>();
      for (const r of rows) {
        const code = String(r?.["ProductID"] ?? "").trim().toUpperCase();
        if (!code) continue;
        const qty = Number(r?.["Quantity"]) || 0;
        const price = Number(r?.["UnitPrice"]) || 0;
        const ex = byCode.get(code);
        if (ex) {
          ex.stock += qty;
          if (price > ex.price) ex.price = price;
        } else {
          byCode.set(code, {
            code,
            name: String(r?.["ProductName"] ?? code),
            unit: String(r?.["UnitOfMeasure"] ?? ""),
            price,
            stock: qty,
            hs: POS_HS_COEFFICIENTS[code] ?? 0,
          });
        }
      }
      this.products = [...byCode.values()].sort(
        (a, b) =>
          (b.stock > 0 ? 1 : 0) - (a.stock > 0 ? 1 : 0) ||
          a.name.localeCompare(b.name, "vi"),
      );
    } catch {
      this.products = [];
      this.loadError =
        "Không tải được tồn kho từ Firebase — kiểm tra mạng rồi bấm Tải lại.";
    }
    this.loading = false;
    this.applySearch();
  }

  applySearch(): void {
    const q = this.query.trim().toLowerCase();
    const matched = q
      ? this.products.filter(
          (p) =>
            p.code.toLowerCase().includes(q) ||
            p.name.toLowerCase().includes(q),
        )
      : this.products;
    this.totalMatches = matched.length;
    this.visibleProducts = matched.slice(0, this.pageSize);
  }

  showMore(): void {
    this.pageSize += 60;
    this.applySearch();
  }

  addToCart(p: PosProduct): void {
    if (p.stock <= 0) return;
    const line = this.cart.find((l) => l.product.code === p.code);
    if (line) {
      if (line.qty < p.stock) line.qty++;
    } else {
      this.cart = [...this.cart, { product: p, qty: 1 }];
    }
    this.refreshCart();
  }

  changeQty(l: CartLine, d: number): void {
    this.setQty(l, l.qty + d);
  }

  setQty(l: CartLine, v: number): void {
    const n = Math.floor(Number(v) || 0);
    if (n <= 0) {
      this.removeLine(l);
      return;
    }
    l.qty = Math.min(n, l.product.stock);
    this.refreshCart();
  }

  removeLine(l: CartLine): void {
    this.cart = this.cart.filter((x) => x !== l);
    this.refreshCart();
  }

  newOrder(): void {
    this.cart = [];
    this.payOpen = false;
    this.panelOpen = false;
    this.refreshCart();
  }

  @HostListener("document:keydown", ["$event"])
  onKey(e: KeyboardEvent): void {
    if (e.key === "F9" && this.cart.length && !this.payOpen) {
      e.preventDefault();
      this.payOpen = true;
    }
  }

  refreshCart(): void {
    this.totalQty = this.cart.reduce((s, l) => s + l.qty, 0);
    this.cartTotal = this.cart.reduce(
      (s, l) => s + l.qty * l.product.price,
      0,
    );
    this.hsAmount = this.cart.reduce(
      (s, l) => s + l.qty * l.product.price * l.product.hs,
      0,
    );
    this.hsPct =
      this.cartTotal > 0
        ? Math.round((this.hsAmount / this.cartTotal) * 1000) / 10
        : 0;
    this.matchPromos();
  }

  /** Lọc khuyến mãi cho giỏ hiện tại — cùng logic bậc tiền với POS thật. */
  private matchPromos(): void {
    this.simGifts = [];
    this.simVouchers = [];
    this.giftCount = 0;
    const book = this.promoBook;
    if (!book || !this.cart.length) return;
    const today = localISO(new Date());
    const firstNamed = book.programs.find((p) => p.name)?.name ?? "";
    const tag = campaignTag(book, this.selectedShop);
    for (const p of book.programs) {
      const t = tierInfo(p);
      if (!t) continue;
      if (!programActiveOn(p, book, today)) continue;
      const amount = t.basis === "hs" ? this.hsAmount : this.cartTotal;
      const displayName = p.name || firstNamed || p.title;
      for (const tier of buildTiers(p, t)) {
        if (tier.threshold > amount) continue;
        for (const line of tier.lines) {
          if (!rowCountsOn(p, line.rowIndex, today)) continue;
          if (/voucher/i.test(line.form)) {
            this.simVouchers.push(line.name || line.code);
            continue;
          }
          const codes = line.code
            ? line.code
                .split(",")
                .map((c) => c.trim())
                .filter(Boolean)
            : [""];
          const k =
            tier.threshold % 1000 === 0
              ? `${tier.threshold / 1000}K`
              : `${tier.threshold}`;
          for (const code of codes) {
            this.simGifts.push({
              title: `[${tag}] ${displayName} HD ${k}${
                t.basis === "hs" ? " HS" : ""
              } TẶNG ${code || "QUÀ"}`,
              sub: code
                ? `- [${code}] ${line.name} – SL: ${line.qty} ${line.unit}`
                : `- ${line.name} – SL: ${line.qty} ${line.unit}`,
            });
          }
        }
      }
    }
    this.giftCount = this.simGifts.length;
  }
}
