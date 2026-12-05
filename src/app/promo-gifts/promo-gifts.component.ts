import { CommonModule } from "@angular/common";
import { Component, OnInit } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { PROMO_SAMPLE_DATA } from "./promo-sample-data";

/**
 * DEMO — Quản lí quà khuyến mãi.
 *
 * Import file Excel theo đúng format "CTKM chung" của nhà thuốc: chỉ đọc
 * sheet "DANH SÁCH CTKM" (các sheet còn lại bỏ qua). Sheet gồm nhiều khối
 * "CHƯƠNG TRÌNH n: ..." — mỗi khối có Tên CT / Thời gian / Thể lệ, một bảng
 * (dòng tiêu đề bắt đầu bằng "STT"), các dòng số liệu, dòng tổng và các dòng
 * lưu ý bắt đầu bằng "⚠". Parser đọc cấu trúc khối một cách tổng quát nên
 * các loại chương trình khác nhau (tặng theo bậc đơn, vòng quay, mua 1 tặng
 * 1, combo, bốc thăm...) đều hiển thị được.
 *
 * Bản demo lưu dữ liệu đã import trong localStorage của trình duyệt; chưa
 * nối Firebase.
 */

interface PromoProgram {
  title: string;
  name: string;
  time: string;
  thele: string;
  headers: string[];
  rows: unknown[][];
  totalsRow: unknown[] | null;
  notes: string[];
}

interface PromoWorkbook {
  fileName: string;
  importedAt: string;
  shop: string;
  period: string;
  author: string;
  programs: PromoProgram[];
}

const STORAGE_KEY = "upharma_promo_gifts_demo_v1";
const CLEARED_KEY = "upharma_promo_gifts_demo_cleared";
const SHEET_NAME = "DANH SÁCH CTKM";

@Component({
  selector: "app-promo-gifts",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="container-fluid py-3 promo-page">
      <div class="promo-import-bar" *ngIf="importing" aria-hidden="true">
        <div class="promo-import-bar-fill"></div>
      </div>
      <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
        <h4 class="mb-0">🎁 Quản lí quà khuyến mãi</h4>
        <span class="badge bg-warning text-dark">DEMO</span>
        <div class="ms-auto d-flex gap-2">
          <button
            type="button"
            class="btn btn-primary btn-sm"
            [disabled]="importing"
            (click)="fileInput.click()"
          >
            {{ importing ? "⏳ Đang import..." : "⬆ Import file Excel" }}
          </button>
          <button
            type="button"
            class="btn btn-outline-success btn-sm"
            *ngIf="data"
            (click)="addProgram()"
          >
            ＋ Thêm chương trình
          </button>
          <button
            type="button"
            class="btn btn-outline-danger btn-sm"
            *ngIf="data"
            (click)="clearData()"
          >
            Xoá dữ liệu
          </button>
        </div>
        <input
          #fileInput
          type="file"
          accept=".xlsx,.xls"
          class="d-none"
          (change)="onFileSelected($event)"
        />
      </div>

      <div *ngIf="error" class="alert alert-danger py-2">{{ error }}</div>
      <div *ngIf="notice" class="alert alert-success py-2">{{ notice }}</div>

      <ng-container *ngIf="data; else emptyState">
        <div class="card mb-3">
          <div class="card-body py-3">
            <div class="row g-2 small" [class.d-none]="editInfo">
              <div class="col-md-3">
                <div class="text-secondary">Cửa hàng / Chi nhánh</div>
                <div class="fw-semibold">{{ data.shop || "—" }}</div>
              </div>
              <div class="col-md-3">
                <div class="text-secondary">Kỳ áp dụng</div>
                <div class="fw-semibold">{{ data.period || "—" }}</div>
              </div>
              <div class="col-md-2">
                <div class="text-secondary">Người lập</div>
                <div class="fw-semibold">{{ data.author || "—" }}</div>
              </div>
              <div class="col-md-4">
                <div class="text-secondary">File đã import</div>
                <div class="fw-semibold text-truncate" [title]="data.fileName">
                  {{ data.fileName }}
                  <span class="text-secondary fw-normal">({{ data.importedAt }})</span>
                </div>
              </div>
            </div>
            <div class="mt-3" *ngIf="editInfo">
              <div class="row g-2 small">
                <div class="col-md-3">
                  <label class="form-label mb-1">Cửa hàng / Chi nhánh</label>
                  <input class="form-control form-control-sm" [ngModel]="data.shop" (ngModelChange)="setInfo('shop', $event)" />
                </div>
                <div class="col-md-3">
                  <label class="form-label mb-1">Kỳ áp dụng</label>
                  <input class="form-control form-control-sm" [ngModel]="data.period" (ngModelChange)="setInfo('period', $event)" />
                </div>
                <div class="col-md-2">
                  <label class="form-label mb-1">Người lập</label>
                  <input class="form-control form-control-sm" [ngModel]="data.author" (ngModelChange)="setInfo('author', $event)" />
                </div>
                <div class="col-md-4 d-flex align-items-end">
                  <button type="button" class="btn btn-success btn-sm" (click)="editInfo = false">✔ Xong</button>
                </div>
              </div>
            </div>
            <div class="mt-3" *ngIf="!editInfo">
              <button type="button" class="btn btn-outline-primary btn-sm" (click)="editInfo = true">
                ✏️ Sửa thông tin
              </button>
            </div>
            <div class="d-flex flex-wrap gap-2 mt-3">
              <span class="badge bg-primary"> {{ stats.programs }} chương trình </span>
              <span class="badge bg-info text-dark"> {{ stats.rows }} dòng quà / voucher </span>
              <span class="badge bg-success">
                Tổng hạch toán: {{ fmtNum(stats.accounting) }} đ
              </span>
            </div>
          </div>
        </div>

        <div class="card mb-3" *ngIf="hasTiers">
          <div class="card-header fw-bold bg-success text-white">
            🧪 Test giỏ hàng — giả lập POS (lọc khuyến mãi theo giá tiền)
          </div>
          <div class="card-body py-3">
            <div class="row g-3">
              <div class="col-lg-5">
                <label class="form-label small fw-semibold">Tổng tiền đơn hàng (đ)</label>
                <input
                  type="number"
                  class="form-control"
                  [(ngModel)]="cartTotal"
                  (ngModelChange)="refreshSimulator()"
                  min="0"
                  step="1000"
                />
                <div class="d-flex flex-wrap gap-1 mt-2">
                  <button
                    type="button"
                    class="btn btn-outline-secondary btn-sm"
                    *ngFor="let amt of quickAmounts"
                    (click)="cartTotal = amt; refreshSimulator()"
                  >
                    {{ amt / 1000 }}K
                  </button>
                </div>
                <label class="form-label small fw-semibold mt-3">
                  Trong đó: tiền hàng hệ số 1 — HS1 (đ)
                </label>
                <input
                  type="number"
                  class="form-control"
                  [(ngModel)]="cartHs1"
                  (ngModelChange)="refreshSimulator()"
                  min="0"
                  step="1000"
                />
                <div class="small text-secondary mt-1">
                  HS1: {{ fmtNum(cartHs1 || 0) }}đ — {{ hs1Pct() }}% của đơn
                  <button
                    type="button"
                    class="btn btn-link btn-sm p-0 ms-1"
                    (click)="cartHs1 = cartTotal; refreshSimulator()"
                  >
                    (HS1 = tổng đơn)
                  </button>
                </div>
                <button type="button" class="btn btn-success w-100 mt-3 promo-pay-btn">
                  🎁 THANH TOÁN (F9) — {{ fmtNum(cartTotal || 0) }}đ
                  <span class="badge bg-danger ms-1">{{ simGifts.length }}</span>
                </button>
                <div class="small text-secondary mt-2">
                  Số món quà lọc được thay đổi trực tiếp theo số tiền nhập ở trên — đúng
                  cách POS đối chiếu giỏ hàng với các bậc khuyến mãi đã import.
                </div>
              </div>
              <div class="col-lg-7">
                <div class="promo-pos-panel">
                  <div class="fw-bold text-success mb-2">Khuyến mại áp dụng cho giỏ này</div>
                  <div
                    *ngIf="simGifts.length === 0"
                    class="text-secondary small py-3 text-center"
                  >
                    Giỏ chưa đạt bậc khuyến mãi nào — thử tăng tổng tiền đơn lên
                    {{ fmtNum(simNextThreshold) }}đ.
                  </div>
                  <div class="promo-pos-item" *ngFor="let g of simGifts">
                    <div class="fw-semibold">
                      [{{ campaignTag() }}] {{ g.programName }} HD {{ g.thresholdK }}K{{
                        g.basis === "hs" ? " HS" : ""
                      }}{{ g.code ? " TẶNG " + g.code : " TẶNG QUÀ" }}
                    </div>
                    <div class="text-secondary small">
                      - {{ g.code ? "[" + g.code + "] " : "" }}{{ g.name }} – SL: 1
                      {{ g.unit }}
                    </div>
                  </div>
                  <div *ngIf="simVouchers.length" class="small mt-2">
                    🎟 Voucher đạt được:
                    <span *ngFor="let v of simVouchers; let last = last">
                      {{ v.name }} (bậc {{ v.thresholdK }}K{{ v.basis === "hs" ? " HS" : "" }}){{
                        last ? "" : ", "
                      }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="input-group mb-3" style="max-width: 460px">
          <span class="input-group-text">🔎</span>
          <input
            type="text"
            class="form-control"
            placeholder="Tìm theo mã hàng, tên sản phẩm, nội dung..."
            [(ngModel)]="query"
          />
        </div>

        <div class="card mb-3" *ngFor="let p of data.programs; let pi = index">
          <div
            class="promo-program-head px-3 py-2 d-flex justify-content-between align-items-start gap-2"
          >
            <div>
              <div class="fw-bold">{{ p.title }}</div>
              <div class="small" *ngIf="p.name || p.time">
                <span *ngIf="p.name"
                  >Tên CT: <b>{{ p.name }}</b></span
                >
                <span *ngIf="p.name && p.time"> · </span>
                <span *ngIf="p.time"
                  >Thời gian: <b>{{ p.time }}</b></span
                >
              </div>
            </div>
            <button
              type="button"
              class="btn btn-sm flex-shrink-0"
              [class.btn-warning]="editingProgram !== pi"
              [class.btn-success]="editingProgram === pi"
              (click)="toggleEdit(pi)"
            >
              {{ editingProgram === pi ? "✔ Xong" : "✏️ Sửa" }}
            </button>
          </div>
          <div class="card-body py-2">
            <div class="small fst-italic mb-2" *ngIf="p.thele">Thể lệ: {{ p.thele }}</div>

            <div class="promo-edit-form mb-2" *ngIf="editingProgram === pi">
              <div class="row g-2 small">
                <div class="col-md-6">
                  <label class="form-label mb-1">Tiêu đề khối</label>
                  <input class="form-control form-control-sm" [ngModel]="p.title" (ngModelChange)="setProgramField(p, 'title', $event)" />
                </div>
                <div class="col-md-3">
                  <label class="form-label mb-1">Tên CT</label>
                  <input class="form-control form-control-sm" [ngModel]="p.name" (ngModelChange)="setProgramField(p, 'name', $event)" />
                </div>
                <div class="col-md-3">
                  <label class="form-label mb-1">Thời gian</label>
                  <input class="form-control form-control-sm" [ngModel]="p.time" (ngModelChange)="setProgramField(p, 'time', $event)" />
                </div>
                <div class="col-12">
                  <label class="form-label mb-1">Thể lệ</label>
                  <input class="form-control form-control-sm" [ngModel]="p.thele" (ngModelChange)="setProgramField(p, 'thele', $event)" />
                </div>
              </div>
            </div>

            <div class="table-responsive" *ngIf="p.headers.length">
              <table class="table table-sm table-bordered align-middle mb-2 promo-table">
                <thead>
                  <tr>
                    <th *ngFor="let h of p.headers">{{ h }}</th>
                    <th *ngIf="editingProgram === pi" style="width: 44px"></th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    *ngFor="let row of visibleRows(p)"
                    [class.promo-sub-row]="isBlank(row[0])"
                  >
                    <td *ngFor="let cell of row; let i = index">
                      <input
                        *ngIf="editingProgram === pi"
                        class="form-control form-control-sm promo-cell-input"
                        [ngModel]="cellText(cell)"
                        (ngModelChange)="setCell(row, i, $event)"
                      />
                      <ng-container *ngIf="editingProgram !== pi">
                        {{ fmtCell(p, i, cell) }}
                      </ng-container>
                    </td>
                    <td *ngIf="editingProgram === pi" class="text-center">
                      <button
                        type="button"
                        class="btn btn-outline-danger btn-sm py-0 px-1"
                        title="Xoá dòng này"
                        (click)="deleteRow(p, row)"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                  <tr *ngIf="visibleRows(p).length === 0">
                    <td
                      [attr.colspan]="p.headers.length + (editingProgram === pi ? 1 : 0)"
                      class="text-center text-secondary py-3"
                    >
                      Không có dòng nào khớp từ khoá tìm kiếm.
                    </td>
                  </tr>
                  <tr *ngIf="p.totalsRow && !query" class="table-warning fw-bold">
                    <td *ngFor="let cell of p.totalsRow; let i = index">
                      {{ fmtCell(p, i, cell) }}
                    </td>
                    <td *ngIf="editingProgram === pi"></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="d-flex flex-wrap gap-2 mb-2" *ngIf="editingProgram === pi">
              <button type="button" class="btn btn-outline-primary btn-sm" (click)="addRow(p)">
                ＋ Thêm dòng
              </button>
              <button type="button" class="btn btn-outline-secondary btn-sm" (click)="addNote(p)">
                ＋ Thêm lưu ý
              </button>
              <button
                type="button"
                class="btn btn-outline-danger btn-sm ms-auto"
                (click)="deleteProgram(pi)"
              >
                🗑 Xoá chương trình này
              </button>
            </div>

            <div class="d-flex flex-wrap gap-2 mb-1" *ngIf="programAccounting(p) > 0">
              <span class="badge bg-success">
                Hạch toán của chương trình: {{ fmtNum(programAccounting(p)) }} đ
              </span>
            </div>
            <div
              *ngFor="let note of p.notes; let ni = index"
              class="alert alert-warning py-1 px-2 small mb-1 d-flex align-items-center gap-2"
            >
              <input
                *ngIf="editingProgram === pi"
                class="form-control form-control-sm"
                [ngModel]="note"
                (ngModelChange)="setNote(p, ni, $event)"
              />
              <span *ngIf="editingProgram !== pi">{{ note }}</span>
              <button
                *ngIf="editingProgram === pi"
                type="button"
                class="btn btn-outline-danger btn-sm py-0 px-1 flex-shrink-0"
                title="Xoá lưu ý"
                (click)="deleteNote(p, ni)"
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        <p class="text-secondary small">
          Bản demo: dữ liệu chỉ lưu trong trình duyệt này (localStorage), chưa đồng bộ
          Firebase. Mọi chỉnh sửa được tự lưu ngay vào trình duyệt; import file mới sẽ
          thay thế dữ liệu đang hiển thị.
        </p>
      </ng-container>

      <ng-template #emptyState>
        <div class="card">
          <div class="card-body text-center py-5">
            <div style="font-size: 44px">🎁</div>
            <h5 class="mt-2">Chưa có dữ liệu khuyến mãi</h5>
            <p class="text-secondary mx-auto" style="max-width: 560px">
              Bấm <b>Import file Excel</b> và chọn file CTKM theo format chung của nhà
              thuốc. Trang chỉ đọc sheet <b>DANH SÁCH CTKM</b>: thông tin cửa hàng, kỳ áp
              dụng và toàn bộ các chương trình (quà theo bậc đơn, vòng quay, mua 1 tặng 1,
              combo, bốc thăm...) sẽ được hiển thị tại đây.
            </p>
            <button
              type="button"
              class="btn btn-primary"
              [disabled]="importing"
              (click)="fileInput.click()"
            >
              {{ importing ? "⏳ Đang import..." : "⬆ Import file Excel" }}
            </button>
          </div>
        </div>
      </ng-template>
    </div>
  `,
  styles: [
    `
      .promo-program-head {
        background: linear-gradient(90deg, #0d172d, #1f355a);
        color: #fff;
        border-radius: 0.375rem 0.375rem 0 0;
      }
      .promo-program-head .small {
        color: rgba(255, 255, 255, 0.85);
      }
      .promo-table thead th {
        background: #0d172d;
        color: #fff;
        text-align: center;
        vertical-align: middle;
        white-space: nowrap;
      }
      .promo-table td {
        vertical-align: middle;
      }
      .promo-sub-row td {
        border-top: none;
      }
      .promo-import-bar {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        height: 4px;
        z-index: 2100;
        background: rgba(13, 110, 253, 0.18);
        overflow: hidden;
      }
      .promo-import-bar-fill {
        height: 100%;
        width: 40%;
        background: #0d6efd;
        border-radius: 2px;
        animation: promo-import-slide 1.1s ease-in-out infinite;
      }
      @keyframes promo-import-slide {
        0% {
          transform: translateX(-110%);
        }
        100% {
          transform: translateX(280%);
        }
      }
      .promo-cell-input {
        min-width: 84px;
      }
      .promo-edit-form {
        background: #fff8e1;
        border: 1px dashed #e0a800;
        border-radius: 8px;
        padding: 10px 12px;
      }
      .promo-pos-panel {
        background: #f4f6fb;
        border-radius: 12px;
        padding: 12px 14px;
        max-height: 430px;
        overflow-y: auto;
      }
      .promo-pos-item {
        background: #fff;
        border-radius: 10px;
        padding: 8px 12px;
        margin-bottom: 8px;
        box-shadow: 0 1px 2px rgba(13, 23, 45, 0.08);
      }
      .promo-pay-btn {
        font-weight: 700;
        font-size: 17px;
        padding: 12px;
        border-radius: 10px;
      }
    `,
  ],
})
export class PromoGiftsComponent implements OnInit {
  data: PromoWorkbook | null = null;
  error = "";
  notice = "";
  importing = false;
  query = "";

  /** Chỉnh sửa: index chương trình đang sửa + cờ sửa thông tin đầu sheet. */
  editingProgram: number | null = null;
  editInfo = false;

  /** Giả lập giỏ hàng POS: tổng tiền đơn + phần tiền hàng hệ số 1 (HS1). */
  // Kết quả lọc giỏ hàng được TÍNH SẴN mỗi khi dữ liệu/giỏ thay đổi và lưu
  // vào field — template chỉ đọc field. (Trước đây template gọi thẳng
  // matchedGifts()/matchedVouchers() ở *ngFor/*ngIf: mỗi lượt kiểm tra thay
  // đổi lại tạo mảng + object mới, Angular phá đi dựng lại danh sách liên
  // tục không dứt khi điều hướng trong app → treo cứng trang.)
  simGifts: ReturnType<PromoGiftsComponent["matchedGifts"]> = [];
  simVouchers: ReturnType<PromoGiftsComponent["matchedVouchers"]> = [];
  simNextThreshold = 0;
  hasTiers = false;
  cartTotal = 369600;
  cartHs1 = 369600;
  quickAmounts = [100000, 150000, 200000, 300000, 600000, 800000, 1000000];

  ngOnInit(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) this.data = JSON.parse(raw) as PromoWorkbook;
    } catch {
      this.data = null;
    }
    // Chưa có dữ liệu đã lưu (và người dùng chưa chủ động xoá) → nạp sẵn dữ
    // liệu mẫu từ file CTKM của chủ shop để mở trang là test được ngay.
    let cleared = false;
    try {
      cleared = localStorage.getItem(CLEARED_KEY) === "1";
    } catch {
      cleared = false;
    }
    if (!this.data && !cleared) {
      this.data = JSON.parse(JSON.stringify(PROMO_SAMPLE_DATA)) as PromoWorkbook;
    }
    this.refreshSimulator();
  }

  get stats(): { programs: number; rows: number; accounting: number } {
    if (!this.data) return { programs: 0, rows: 0, accounting: 0 };
    let rows = 0;
    let accounting = 0;
    for (const p of this.data.programs) {
      rows += p.rows.length;
      accounting += this.programAccounting(p);
    }
    return { programs: this.data.programs.length, rows, accounting };
  }

  /** Cột hạch toán = cột có tiêu đề "Hạch Toán" hoặc "Thành tiền". */
  programAccounting(p: PromoProgram): number {
    const idx = p.headers.findIndex((h) => /hạch toán|thành tiền/i.test(h));
    if (idx < 0) return 0;
    let sum = 0;
    for (const row of p.rows) {
      const v = row[idx];
      if (typeof v === "number" && Number.isFinite(v)) sum += v;
    }
    return sum;
  }

  /** Các chương trình có bảng bậc theo giá tiền (cột "Giá Trị ... Từ"). */
  tierPrograms(): PromoProgram[] {
    if (!this.data) return [];
    return this.data.programs.filter((p) => this.thresholdCol(p) >= 0);
  }

  private thresholdCol(p: PromoProgram): number {
    return p.headers.findIndex((h) => /giá trị.*từ/i.test(h));
  }

  private colByHeader(p: PromoProgram, re: RegExp): number {
    return p.headers.findIndex((h) => re.test(h));
  }

  private num(v: unknown): number {
    const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^\d.-]/g, ""));
    return Number.isFinite(n) ? n : 0;
  }

  private programDisplayName(p: PromoProgram): string {
    if (p.name) return p.name;
    const named = this.data?.programs.find((x) => x.name);
    return named ? named.name : p.title;
  }

  /** Nhãn kiểu POS: [CTKM T12 NT25] — tháng lấy từ kỳ áp dụng, NT từ tên cửa hàng. */
  campaignTag(): string {
    if (!this.data) return "CTKM";
    const m = this.data.period.match(/(\d{1,2})\/(\d{1,2})/);
    const month = m ? m[2] : "";
    const shop = this.data.shop.match(/(\d+)\s*$/);
    const nt = shop ? ` NT${shop[1]}` : "";
    return month ? `CTKM T${month}${nt}` : "CTKM";
  }

  hs1Pct(): number {
    if (!this.cartTotal) return 0;
    return Math.round(((this.cartHs1 || 0) / this.cartTotal) * 1000) / 10;
  }

  /** Gom các dòng của một chương trình thành từng bậc (STT / ngưỡng tiền). */
  private tiersOf(p: PromoProgram): {
    threshold: number;
    lines: { form: string; code: string; name: string; unit: string }[];
  }[] {
    const tCol = this.thresholdCol(p);
    const formCol = this.colByHeader(p, /hình thức/i);
    const codeCol = this.colByHeader(p, /mã hàng/i);
    const nameCol = this.colByHeader(p, /tên sản phẩm/i);
    const unitCol = this.colByHeader(p, /đvt/i);
    const tiers: {
      threshold: number;
      lines: { form: string; code: string; name: string; unit: string }[];
    }[] = [];
    let cur: (typeof tiers)[number] | null = null;
    for (const row of p.rows) {
      const t = this.num(row[tCol]);
      if (t > 0) {
        cur = { threshold: t, lines: [] };
        tiers.push(cur);
      }
      if (!cur) continue;
      cur.lines.push({
        form: String(row[formCol] ?? "").trim(),
        code: String(row[codeCol] ?? "").trim(),
        name: String(row[nameCol] ?? "").trim(),
        unit: String(row[unitCol] ?? "").trim(),
      });
    }
    return tiers;
  }

  /** Tính sẵn kết quả giỏ hàng vào các field sim* cho template đọc. */
  refreshSimulator(): void {
    this.hasTiers = this.tierPrograms().length > 0;
    this.simGifts = this.hasTiers ? this.matchedGifts() : [];
    this.simVouchers = this.hasTiers ? this.matchedVouchers() : [];
    this.simNextThreshold = this.hasTiers ? this.nextThreshold() : 0;
  }

  /** Quà (không gồm voucher) mà giỏ hiện tại đạt được, theo đúng logic POS. */
  matchedGifts(): {
    programName: string;
    thresholdK: number;
    basis: "order" | "hs";
    code: string;
    name: string;
    unit: string;
  }[] {
    const out: {
      programName: string;
      thresholdK: number;
      basis: "order" | "hs";
      code: string;
      name: string;
      unit: string;
    }[] = [];
    for (const p of this.tierPrograms()) {
      const basis: "order" | "hs" = /hs1|hệ số/i.test(p.headers[this.thresholdCol(p)])
        ? "hs"
        : "order";
      const amount = basis === "hs" ? this.cartHs1 || 0 : this.cartTotal || 0;
      for (const tier of this.tiersOf(p)) {
        if (tier.threshold > amount) continue;
        for (const line of tier.lines) {
          if (/voucher/i.test(line.form)) continue;
          const codes = line.code
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean);
          if (codes.length === 0 && line.name) codes.push("");
          for (const code of codes) {
            out.push({
              programName: this.programDisplayName(p),
              thresholdK: Math.round(tier.threshold / 1000),
              basis,
              code,
              name: line.name,
              unit: line.unit,
            });
          }
        }
      }
    }
    return out;
  }

  matchedVouchers(): { name: string; thresholdK: number; basis: "order" | "hs" }[] {
    const out: { name: string; thresholdK: number; basis: "order" | "hs" }[] = [];
    for (const p of this.tierPrograms()) {
      const basis: "order" | "hs" = /hs1|hệ số/i.test(p.headers[this.thresholdCol(p)])
        ? "hs"
        : "order";
      const amount = basis === "hs" ? this.cartHs1 || 0 : this.cartTotal || 0;
      for (const tier of this.tiersOf(p)) {
        if (tier.threshold > amount) continue;
        for (const line of tier.lines) {
          if (/voucher/i.test(line.form)) {
            out.push({
              name: line.name || line.code,
              thresholdK: Math.round(tier.threshold / 1000),
              basis,
            });
          }
        }
      }
    }
    return out;
  }

  /** Ngưỡng tiền thấp nhất chưa đạt — gợi ý cho giỏ trống. */
  nextThreshold(): number {
    let best = 0;
    for (const p of this.tierPrograms()) {
      const basis = /hs1|hệ số/i.test(p.headers[this.thresholdCol(p)]) ? "hs" : "order";
      const amount = basis === "hs" ? this.cartHs1 || 0 : this.cartTotal || 0;
      for (const tier of this.tiersOf(p)) {
        if (tier.threshold > amount && (best === 0 || tier.threshold < best)) {
          best = tier.threshold;
        }
      }
    }
    return best;
  }

  visibleRows(p: PromoProgram): unknown[][] {
    // Đang sửa chương trình nào thì luôn hiện đủ dòng của nó (bỏ qua ô tìm kiếm)
    if (this.data && this.editingProgram === this.data.programs.indexOf(p)) {
      return p.rows;
    }
    const q = this.query.trim().toLowerCase();
    if (!q) return p.rows;
    return p.rows.filter((row) =>
      row.some((c) => c != null && String(c).toLowerCase().includes(q)),
    );
  }

  isBlank(v: unknown): boolean {
    return v == null || String(v).trim() === "";
  }

  fmtNum(v: number): string {
    return new Intl.NumberFormat("vi-VN").format(v);
  }

  fmtCell(p: PromoProgram, col: number, value: unknown): string {
    if (value == null) return "";
    if (typeof value === "number") {
      const header = p.headers[col] || "";
      if (/xác suất/i.test(header)) {
        if (value <= 1) {
          const pct = Math.round(value * 10000) / 100;
          return `${new Intl.NumberFormat("vi-VN").format(pct)}%`;
        }
        return `${new Intl.NumberFormat("vi-VN").format(value)}%`;
      }
      return this.fmtNum(value);
    }
    return String(value);
  }

  // ---------- Chỉnh sửa (tự lưu vào localStorage sau mỗi thay đổi) ----------

  private persist(): void {
    this.refreshSimulator();
    try {
      if (this.data) localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      /* ignore */
    }
  }

  toggleEdit(i: number): void {
    this.editingProgram = this.editingProgram === i ? null : i;
  }

  setInfo(field: "shop" | "period" | "author", value: string): void {
    if (!this.data) return;
    this.data[field] = value;
    this.persist();
  }

  setProgramField(
    p: PromoProgram,
    field: "title" | "name" | "time" | "thele",
    value: string,
  ): void {
    p[field] = value;
    this.persist();
  }

  cellText(v: unknown): string {
    return v == null ? "" : String(v);
  }

  /** Ô chỉ chứa số (kiểu VN: 150.000 hoặc 2,5) thì lưu dạng số, còn lại giữ chữ. */
  setCell(row: unknown[], col: number, raw: string): void {
    const t = (raw ?? "").trim();
    if (t === "") {
      row[col] = null;
    } else if (/^[\d.,]+$/.test(t) && /\d/.test(t)) {
      const n = Number(t.replace(/\./g, "").replace(",", "."));
      row[col] = Number.isFinite(n) ? n : t;
    } else {
      row[col] = t;
    }
    this.persist();
  }

  addRow(p: PromoProgram): void {
    p.rows.push(new Array(p.headers.length).fill(null));
    this.persist();
  }

  deleteRow(p: PromoProgram, row: unknown[]): void {
    const i = p.rows.indexOf(row);
    if (i >= 0) p.rows.splice(i, 1);
    this.persist();
  }

  addNote(p: PromoProgram): void {
    p.notes.push("⚠ ");
    this.persist();
  }

  setNote(p: PromoProgram, ni: number, value: string): void {
    p.notes[ni] = value;
    this.persist();
  }

  deleteNote(p: PromoProgram, ni: number): void {
    p.notes.splice(ni, 1);
    this.persist();
  }

  addProgram(): void {
    if (!this.data) return;
    const headers = [
      "STT",
      "Nội Dung",
      "Giá Trị Đơn Từ (đ)",
      "Hình Thức KM",
      "Giá Trị KM (đ)",
      "Mã Hàng",
      "Tên Sản Phẩm",
      "ĐVT",
      "SL",
      "Giá Set",
      "Hạch Toán",
    ];
    this.data.programs.push({
      title: `CHƯƠNG TRÌNH ${this.data.programs.length + 1}: CHƯƠNG TRÌNH MỚI`,
      name: "",
      time: "",
      thele: "",
      headers,
      rows: [new Array(headers.length).fill(null)],
      totalsRow: null,
      notes: [],
    });
    this.editingProgram = this.data.programs.length - 1;
    this.persist();
  }

  deleteProgram(i: number): void {
    if (!this.data) return;
    this.data.programs.splice(i, 1);
    this.editingProgram = null;
    this.persist();
  }

  clearData(): void {
    this.data = null;
    this.refreshSimulator();
    this.editingProgram = null;
    this.editInfo = false;
    this.query = "";
    this.error = "";
    this.notice = "";
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.setItem(CLEARED_KEY, "1");
    } catch {
      /* ignore */
    }
  }

  async onFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    this.error = "";
    this.notice = "";
    this.importing = true;
    try {
      // Nhường một nhịp để thanh loading kịp hiện trước khi đọc file (việc nặng)
      await new Promise((r) => setTimeout(r, 60));
      // Thư viện đọc Excel chỉ tải khi bấm import — không nằm trong gói trang,
      // nên mở trang lần đầu nhẹ và nhanh hơn hẳn.
      const XLSX = await import("xlsx");
      const buf = await file.arrayBuffer();
      // Đọc metadata trước (rất nhẹ) để biết file có sheet cần lấy hay không,
      // rồi CHỈ parse sheet DANH SÁCH CTKM — bỏ qua các sheet danh sách hàng
      // nghìn dòng khiến việc import bị đứng máy như trước.
      const meta = XLSX.read(buf, { type: "array", bookSheets: true });
      if (!meta.SheetNames.includes(SHEET_NAME)) {
        this.error = `Không tìm thấy sheet "${SHEET_NAME}" trong file. Các sheet có trong file: ${meta.SheetNames.join(", ")}.`;
        return;
      }
      const wb = XLSX.read(buf, { type: "array", sheets: [SHEET_NAME] });
      const ws = wb.Sheets[SHEET_NAME];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
        header: 1,
        defval: null,
        raw: true,
      });
      const parsed = parsePromoSheet(rows);
      if (parsed.programs.length === 0) {
        this.error =
          'Sheet "DANH SÁCH CTKM" không có khối "CHƯƠNG TRÌNH" nào — kiểm tra lại format file.';
        return;
      }
      parsed.fileName = file.name;
      parsed.importedAt = new Date().toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
      });
      this.data = parsed;
      this.refreshSimulator();
      this.editingProgram = null;
      this.editInfo = false;
      this.query = "";
      this.notice = `Đã import ${parsed.programs.length} chương trình từ sheet "${SHEET_NAME}".`;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        localStorage.removeItem(CLEARED_KEY);
      } catch {
        /* dữ liệu vẫn hiển thị trong phiên này dù không lưu được */
      }
    } catch (e) {
      this.error = `Không đọc được file Excel: ${e instanceof Error ? e.message : e}`;
    } finally {
      this.importing = false;
    }
  }
}

/** Đọc sheet DANH SÁCH CTKM (dạng mảng dòng) thành danh sách chương trình. */
function parsePromoSheet(rows: unknown[][]): PromoWorkbook {
  const text = (v: unknown): string => (v == null ? "" : String(v).trim());
  const book: PromoWorkbook = {
    fileName: "",
    importedAt: "",
    shop: "",
    period: "",
    author: "",
    programs: [],
  };
  let current: PromoProgram | null = null;

  for (const row of rows) {
    if (!row) continue;
    const cells = row.map(text);
    const a = cells[0] || "";
    const firstText = cells.find((c) => c !== "") || "";

    // Thông tin đầu sheet (chỉ trước chương trình đầu tiên)
    if (!current) {
      if (/cửa hàng/i.test(a)) book.shop = cells[1] || "";
      else if (/kỳ áp dụng/i.test(a)) book.period = cells[1] || "";
      else if (/người lập/i.test(a)) book.author = cells[1] || "";
    }

    // Bắt đầu một chương trình mới
    if (/^chương trình/i.test(a)) {
      current = {
        title: a.replace(/\s+/g, " "),
        name: "",
        time: "",
        thele: "",
        headers: [],
        rows: [],
        totalsRow: null,
        notes: [],
      };
      book.programs.push(current);
      continue;
    }
    if (!current) continue;

    if (/^tên ct/i.test(a)) {
      current.name = cells[1] || "";
      const tIdx = cells.findIndex((c) => /^thời gian/i.test(c));
      if (tIdx >= 0) current.time = cells[tIdx + 1] || "";
      continue;
    }
    if (/^thể lệ/i.test(a)) {
      const parts = [a.replace(/^thể lệ:?\s*/i, ""), ...cells.slice(1)].filter(Boolean);
      current.thele = parts.join(" ");
      continue;
    }
    if (firstText.startsWith("⚠")) {
      current.notes.push(firstText);
      continue;
    }
    if (a === "STT") {
      const last = cells.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
      const width = last.length ? last[last.length - 1] + 1 : 0;
      current.headers = cells.slice(0, width);
      continue;
    }
    if (/^tổng/i.test(firstText)) {
      current.totalsRow = row.slice(0, Math.max(current.headers.length, 1));
      continue;
    }
    // Dòng số liệu: sau khi đã có tiêu đề bảng và có ít nhất 1 ô có dữ liệu
    if (current.headers.length && cells.some((c) => c !== "")) {
      current.rows.push(row.slice(0, current.headers.length));
    }
  }
  return book;
}
