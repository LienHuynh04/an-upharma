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

export interface PromoProgram {
  title: string;
  name: string;
  time: string;
  thele: string;
  headers: string[];
  rows: unknown[][];
  totalsRow: unknown[] | null;
  notes: string[];
  /** Lịch áp dụng: các khoảng ngày [from, to] dạng ISO yyyy-mm-dd, đọc từ cột
   *  Thời gian của file (một chương trình có thể chạy nhiều đợt rời nhau). */
  periods: { from: string; to: string }[];
  /** Thông tin riêng theo TỪNG DÒNG quà, song song với rows (cùng index):
   *  hết quà riêng của món đó + khoảng ngày áp dụng riêng của món đó. */
  rowMeta: PromoRowMeta[];
}

type PromoStatus = "active" | "upcoming" | "expired";

/** Trang này chỉ quản lí quà cho 3 nhà chính của chuỗi An. */
const PROMO_SHOP_CODES = ["SHOP0025", "SHOP0097", "SHOP0144"];

interface PromoPeriodChip {
  label: string;
  from: string | null;
  to: string | null;
  /** Đợt này có chứa ngày đang xem hay không (chip được tô active). */
  active: boolean;
}

interface PromoRowMeta {
  out?: boolean;
  from?: string;
  to?: string;
}

export interface PromoWorkbook {
  fileName: string;
  importedAt: string;
  shop: string;
  period: string;
  author: string;
  programs: PromoProgram[];
}

const STORAGE_KEY = "upharma_promo_gifts_demo_v1";
const STORAGE_KEY_V2 = "upharma_promo_gifts_v2";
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
            class="btn btn-outline-danger btn-sm"
            *ngIf="data"
            (click)="clearData()"
          >
            Xoá dữ liệu {{ selectedShopLabel }}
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

      <div class="card mb-3">
        <div class="card-body py-2">
          <div class="d-flex flex-wrap align-items-center gap-2">
            <span class="fw-semibold small">Nhà thuốc:</span>
            <button
              type="button"
              class="btn btn-sm"
              *ngFor="let sm of shopSummaries"
              [class.btn-primary]="sm.code === selectedShop"
              [class.btn-outline-primary]="sm.code !== selectedShop"
              (click)="selectShop(sm.code)"
            >
              {{ sm.label }}
              <span
                class="badge ms-1"
                [class.bg-success]="sm.hasData"
                [class.bg-secondary]="!sm.hasData"
              >
                {{ sm.hasData ? sm.programs + " CT" : "chưa có dữ liệu" }}
              </span>
            </button>
            <div class="ms-auto d-flex align-items-center gap-2">
              <label class="small fw-semibold mb-0" for="promoViewDate">Xem theo ngày:</label>
              <input
                id="promoViewDate"
                type="date"
                class="form-control form-control-sm"
                style="width: 165px"
                [ngModel]="viewDate"
                (ngModelChange)="setViewDate($event)"
              />
              <button type="button" class="btn btn-outline-secondary btn-sm" (click)="backToToday()">
                Hôm nay
              </button>
            </div>
          </div>
          <div class="small text-secondary mt-1" *ngIf="shopSummaries.length">
            Mỗi nhà có bộ khuyến mãi riêng. Trạng thái chương trình và giỏ hàng test
            đều tính theo ngày đang xem ({{ fmtViewDate() }}).
          </div>
        </div>
      </div>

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
                  <div class="small text-secondary mb-2">
                    Chỉ tính các chương trình 🟢 Đang chạy ngày {{ fmtViewDate() }}.
                  </div>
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

        <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
          <div class="input-group" style="max-width: 420px">
            <span class="input-group-text">🔎</span>
            <input
              type="text"
              class="form-control"
              placeholder="Tìm theo mã hàng, tên sản phẩm, nội dung..."
              [(ngModel)]="query"
            />
          </div>
          <div class="d-flex align-items-center gap-1">
            <span class="small fw-semibold">Lọc quà theo khoảng ngày:</span>
            <input
              id="promoFilterFrom"
              type="date"
              class="form-control form-control-sm"
              style="width: 150px"
              [ngModel]="filterFrom"
              (ngModelChange)="filterFrom = $event"
            />
            <span>→</span>
            <input
              id="promoFilterTo"
              type="date"
              class="form-control form-control-sm"
              style="width: 150px"
              [ngModel]="filterTo"
              (ngModelChange)="filterTo = $event"
            />
            <button
              type="button"
              class="btn btn-outline-secondary btn-sm"
              *ngIf="filterFrom || filterTo"
              (click)="filterFrom = ''; filterTo = ''"
            >
              ✕ Xoá lọc
            </button>
          </div>
        </div>

        <div class="promo-accordion mb-3">
        <div
          class="card promo-panel"
          *ngFor="let p of data.programs; let pi = index"
        >
          <div
            class="promo-program-head px-3 py-2 d-flex justify-content-between align-items-center gap-2"
            [class.promo-head-open]="!isCollapsed(p)"
          >
            <button
              type="button"
              class="promo-collapse-btn"
              [attr.aria-label]="isCollapsed(p) ? 'Mở bảng này' : 'Thu gọn bảng này'"
              [title]="isCollapsed(p) ? 'Mở bảng này' : 'Thu gọn bảng này'"
              (click)="toggleCollapse(p)"
            >
              <span class="promo-chevron" [class.promo-chevron-closed]="isCollapsed(p)">❯</span>
            </button>
            <div class="flex-grow-1" style="cursor: pointer" (click)="toggleCollapse(p)">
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
              <div class="small mt-1 d-flex flex-wrap gap-1 align-items-center">
                <span class="badge" [ngClass]="statusClass(programStatuses[pi])">
                  {{ statusLabel(programStatuses[pi]) }}
                </span>
                <ng-container *ngFor="let chip of periodChipsList[pi]">
                  <button
                    *ngIf="chip.from"
                    type="button"
                    class="badge bg-light text-dark border promo-period-chip"
                    [class.promo-chip-active]="chip.active"
                    title="Bấm để xem theo ngày bắt đầu đợt này"
                    (click)="viewPeriod(chip)"
                  >
                    📅 {{ chip.label }}
                  </button>
                  <span
                    *ngIf="!chip.from"
                    class="badge bg-light text-dark border"
                  >
                    📅 {{ chip.label }}
                  </span>
                </ng-container>
                <span class="opacity-75" *ngIf="periodFallbackList[pi]">
                  (theo kỳ chung của file)
                </span>
              </div>
            </div>
            <div class="d-flex gap-1 flex-shrink-0">
              <button
                type="button"
                class="btn btn-sm"
                [class.btn-danger]="isOutFilterOn(p)"
                [class.btn-outline-light]="!isOutFilterOn(p)"
                title="Lọc của bảng này: chỉ hiện các món đã đánh dấu hết quà"
                (click)="toggleOutFilter(p)"
              >
                📦 Hết quà
              </button>
              <button
                type="button"
                class="btn btn-sm"
                [class.btn-warning]="editingProgram !== pi"
                [class.btn-success]="editingProgram === pi"
                (click)="toggleEdit(pi)"
              >
                {{ editingProgram === pi ? "✔ Xong" : "✏️ Sửa" }}
              </button>
            </div>
          </div>
          <div class="card-body py-2" *ngIf="!isCollapsed(p)">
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
                <div class="col-12">
                  <label class="form-label mb-1">Lịch áp dụng (các khoảng ngày)</label>
                  <div
                    class="d-flex flex-wrap align-items-center gap-2 mb-1"
                    *ngFor="let per of p.periods; let peri = index"
                  >
                    <input
                      type="date"
                      class="form-control form-control-sm"
                      style="width: 165px"
                      [ngModel]="per.from"
                      (ngModelChange)="setPeriodField(p, peri, 'from', $event)"
                    />
                    <span>→</span>
                    <input
                      type="date"
                      class="form-control form-control-sm"
                      style="width: 165px"
                      [ngModel]="per.to"
                      (ngModelChange)="setPeriodField(p, peri, 'to', $event)"
                    />
                    <button
                      type="button"
                      class="btn btn-outline-danger btn-sm py-0 px-1"
                      title="Xoá khoảng này"
                      (click)="removePeriod(p, peri)"
                    >
                      ✕
                    </button>
                  </div>
                  <button type="button" class="btn btn-outline-primary btn-sm" (click)="addPeriod(p)">
                    ＋ Thêm khoảng ngày
                  </button>
                  <span class="text-secondary ms-2" *ngIf="!p.periods.length">
                    Chưa có lịch riêng — chạy theo kỳ áp dụng chung của file.
                  </span>
                </div>
              </div>
            </div>

            <div class="table-responsive" *ngIf="p.headers.length">
              <table class="table table-sm table-bordered align-middle mb-2 promo-table">
                <thead>
                  <tr>
                    <th *ngFor="let h of p.headers" [style.width]="colWidth(h)">{{ h }}</th>
                    <th style="min-width: 128px">Ngày áp dụng</th>
                    <th style="width: 124px">Action</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    *ngFor="let row of visibleRows(p)"
                    [class.promo-sub-row]="isBlank(row[0])"
                    [class.promo-row-out]="isRowOut(p, row)"
                  >
                    <td *ngFor="let cell of row; let i = index">
                      <input
                        *ngIf="isRowEditing(row)"
                        class="form-control form-control-sm promo-cell-input"
                        [ngModel]="cellText(cell)"
                        (ngModelChange)="setCell(row, i, $event)"
                      />
                      <ng-container *ngIf="!isRowEditing(row)">
                        {{ fmtCell(p, i, cell) }}
                      </ng-container>
                    </td>
                    <td>
                      <ng-container *ngIf="!isRowEditing(row)">
                        <span
                          class="badge bg-light text-dark border"
                          *ngIf="rowDateLabel(p, row) as dl; else allDays"
                        >
                          📅 {{ dl }}
                        </span>
                        <ng-template #allDays>
                          <span class="text-secondary small">Mọi ngày</span>
                        </ng-template>
                        <div *ngIf="isRowOut(p, row)">
                          <span class="badge bg-danger mt-1">📦 Hết quà</span>
                        </div>
                      </ng-container>
                      <ng-container *ngIf="isRowEditing(row)">
                        <input
                          type="date"
                          class="form-control form-control-sm mb-1"
                          title="Áp dụng từ ngày"
                          [ngModel]="metaOf(p, row).from || ''"
                          (ngModelChange)="setRowDate(p, row, 'from', $event)"
                        />
                        <input
                          type="date"
                          class="form-control form-control-sm"
                          title="Áp dụng đến ngày"
                          [ngModel]="metaOf(p, row).to || ''"
                          (ngModelChange)="setRowDate(p, row, 'to', $event)"
                        />
                      </ng-container>
                    </td>
                    <td class="text-center text-nowrap">
                      <button
                        type="button"
                        class="btn btn-sm promo-act me-1"
                        [class.btn-success]="isRowEditing(row)"
                        [class.btn-outline-primary]="!isRowEditing(row)"
                        [attr.data-tip]="isRowEditing(row) ? 'Xong' : 'Sửa dòng này'"
                        (click)="toggleRowEdit(row)"
                      >
                        {{ isRowEditing(row) ? "✔" : "✏️" }}
                      </button>
                      <button
                        type="button"
                        class="btn btn-sm promo-act me-1"
                        [class.btn-danger]="isRowOut(p, row)"
                        [class.btn-outline-secondary]="!isRowOut(p, row)"
                        [attr.data-tip]="
                          isRowOut(p, row)
                            ? 'Mở lại món này'
                            : 'Đánh dấu món này đã hết quà'
                        "
                        (click)="toggleRowOut(p, row)"
                      >
                        📦
                      </button>
                      <button
                        type="button"
                        class="btn btn-outline-danger btn-sm promo-act"
                        data-tip="Xoá dòng này"
                        (click)="deleteRow(p, row)"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                  <tr *ngIf="visibleRows(p).length === 0">
                    <td
                      [attr.colspan]="p.headers.length + 2"
                      class="text-center text-secondary py-3"
                    >
                      Không có dòng nào khớp bộ lọc.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div
              class="promo-totals-line"
              *ngIf="p.totalsRow && !query && !filterFrom && !filterTo"
            >
              <ng-container *ngFor="let cell of p.totalsRow; let i = index">
                <span *ngIf="i === 0" class="fw-bold">{{ cell }}</span>
                <span *ngIf="i > 0 && cell !== null && cell !== ''">
                  · {{ p.headers[i] }}: <b>{{ fmtCell(p, i, cell) }}</b>
                </span>
              </ng-container>
            </div>

            <div class="mb-2">
              <button type="button" class="btn btn-outline-primary btn-sm" (click)="addRow(p)">
                ＋ Thêm dòng
              </button>
            </div>

            <div class="d-flex flex-wrap gap-2 mb-2" *ngIf="editingProgram === pi">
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
        </div>

        <p class="text-secondary small">
          Bản demo: dữ liệu lưu riêng theo từng nhà thuốc trong trình duyệt này
          (localStorage), chưa đồng bộ Firebase. Mọi chỉnh sửa được tự lưu ngay.
          Import file mới sẽ mở màn hình kiểm tra trước — chỉ khi bấm OK mới áp
          dụng và thay thế dữ liệu của nhà được chọn.
        </p>
      </ng-container>

      <ng-template #emptyState>
        <div class="card">
          <div class="card-body text-center py-5">
            <div style="font-size: 44px">🎁</div>
            <h5 class="mt-2">Chưa có dữ liệu khuyến mãi — {{ selectedShopLabel }}</h5>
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

      <div class="promo-review-backdrop" *ngIf="review">
        <div class="promo-review-card card shadow">
          <div class="card-header d-flex justify-content-between align-items-center gap-2">
            <b>🔎 Kiểm tra dữ liệu trước khi áp dụng</b>
            <span class="small text-secondary text-truncate">{{ review.fileName }}</span>
          </div>
          <div class="card-body">
            <div class="row g-2 small mb-2">
              <div class="col-md-4">
                <div class="text-secondary">Cửa hàng / Chi nhánh (trong file)</div>
                <div class="fw-semibold">{{ review.shop || "—" }}</div>
              </div>
              <div class="col-md-4">
                <div class="text-secondary">Kỳ áp dụng</div>
                <div class="fw-semibold">{{ review.period || "—" }}</div>
              </div>
              <div class="col-md-4">
                <div class="text-secondary">Người lập</div>
                <div class="fw-semibold">{{ review.author || "—" }}</div>
              </div>
            </div>
            <div class="d-flex flex-wrap gap-2 mb-3">
              <span class="badge bg-primary">{{ review.programs.length }} chương trình</span>
              <span class="badge bg-info text-dark">{{ reviewRows }} dòng quà / voucher</span>
              <span class="badge bg-success">Tổng hạch toán: {{ fmtNum(reviewAccounting) }} đ</span>
            </div>

            <div class="border rounded p-2 mb-3">
              <div class="small fw-semibold mb-1">Áp dụng vào nhà:</div>
              <div *ngIf="reviewFileShop">
                <div class="small mb-2">
                  File này thuộc về <b>{{ shopLabelOf(reviewFileShop) }}</b>
                  <span *ngIf="reviewFileShop === selectedShop">(đúng nhà đang chọn ✓)</span>
                </div>
                <div class="alert alert-warning py-2 mb-2" *ngIf="reviewFileShop !== selectedShop">
                  ⚠ Bạn đang xem {{ selectedShopLabel }} nhưng file này là của
                  {{ shopLabelOf(reviewFileShop) }} — chọn đúng nhà trước khi áp dụng.
                </div>
                <div class="d-flex flex-wrap gap-2">
                  <button
                    type="button"
                    class="btn btn-sm"
                    [class.btn-primary]="reviewTarget === reviewFileShop"
                    [class.btn-outline-primary]="reviewTarget !== reviewFileShop"
                    (click)="reviewTarget = reviewFileShop"
                  >
                    {{ shopLabelOf(reviewFileShop) }} (theo file)
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    *ngIf="reviewFileShop !== selectedShop"
                    [class.btn-primary]="reviewTarget === selectedShop"
                    [class.btn-outline-primary]="reviewTarget !== selectedShop"
                    (click)="reviewTarget = selectedShop"
                  >
                    {{ selectedShopLabel }} (nhà đang chọn)
                  </button>
                </div>
              </div>
              <div *ngIf="!reviewFileShop">
                <div class="small text-secondary mb-1">
                  Không nhận diện được nhà từ tên trong file — chọn nhà để áp dụng:
                </div>
                <select
                  class="form-select form-select-sm"
                  style="max-width: 260px"
                  [ngModel]="reviewTarget"
                  (ngModelChange)="reviewTarget = $event"
                >
                  <option *ngFor="let sh of shops" [value]="sh.code">{{ sh.label }}</option>
                </select>
              </div>
              <div class="alert alert-info py-2 mt-2 mb-0" *ngIf="reviewTargetBook() as tb">
                {{ shopLabelOf(reviewTarget) }} hiện đang có {{ tb.programs.length }} chương
                trình (import lúc {{ tb.importedAt }}). Bấm OK sẽ
                <b>thay thế toàn bộ</b> dữ liệu của nhà này.
              </div>
            </div>

            <div class="alert alert-warning py-2" *ngIf="reviewWarnings.length">
              <div class="fw-bold mb-1">⚠ Điểm cần kiểm tra:</div>
              <ul class="mb-0 ps-3">
                <li *ngFor="let w of reviewWarnings">{{ w }}</li>
              </ul>
            </div>

            <div class="mb-3" *ngFor="let p of review.programs">
              <div class="fw-bold">{{ p.title }}</div>
              <div class="small text-secondary" *ngIf="p.name || p.time">
                <span *ngIf="p.name">Tên CT: <b>{{ p.name }}</b></span>
                <span *ngIf="p.name && p.time"> · </span>
                <span *ngIf="p.time">Thời gian: <b>{{ p.time }}</b></span>
              </div>
              <div class="small mb-1" *ngIf="p.periods.length">
                <span class="me-1">Lịch đọc được:</span>
                <span class="badge bg-light text-dark border me-1" *ngFor="let r of p.periods">
                  📅 {{ fmtDateVN(r.from) }} – {{ fmtDateVN(r.to) }}
                </span>
              </div>
              <div class="table-responsive" *ngIf="p.headers.length">
                <table class="table table-sm table-bordered align-middle mb-1 promo-table">
                  <thead>
                    <tr>
                      <th *ngFor="let h of p.headers" [style.width]="colWidth(h)">{{ h }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr *ngFor="let row of p.rows" [class.promo-sub-row]="isBlank(row[0])">
                      <td *ngFor="let cell of row; let i = index">{{ fmtCell(p, i, cell) }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="promo-totals-line" *ngIf="p.totalsRow">
                <ng-container *ngFor="let cell of p.totalsRow; let i = index">
                  <span *ngIf="i === 0" class="fw-bold">{{ cell }}</span>
                  <span *ngIf="i > 0 && cell !== null && cell !== ''">
                    · {{ p.headers[i] }}: <b>{{ fmtCell(p, i, cell) }}</b>
                  </span>
                </ng-container>
              </div>
              <div
                class="alert alert-warning py-1 px-2 small mb-1"
                *ngFor="let note of p.notes"
              >
                {{ note }}
              </div>
            </div>
          </div>
          <div class="card-footer d-flex justify-content-end gap-2">
            <button type="button" class="btn btn-outline-secondary" (click)="cancelReview()">
              Huỷ — không áp dụng
            </button>
            <button type="button" class="btn btn-success" (click)="applyReview()">
              ✔ OK — Áp dụng vào {{ shopLabelOf(reviewTarget) }}
            </button>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [
    `
      .promo-program-head {
        background: linear-gradient(90deg, #0d172d, #1f355a);
        color: #fff;
        border-radius: 0.375rem 0.375rem 0 0;
        transition: filter 0.15s ease, background 0.15s ease;
      }
      /* Hover vào đầu panel thì sáng lên; panel đang mở thì nền khác hẳn
         + gạch vàng bên dưới để biết mình đang ở panel nào. */
      .promo-program-head:hover {
        filter: brightness(1.4);
      }
      .promo-program-head.promo-head-open {
        background: linear-gradient(90deg, #1d3a6b, #2f5aa0);
        box-shadow: inset 0 -3px 0 #ffc107;
      }
      /* Chip khoảng ngày: hover sáng + nhích lên, focus có vòng vàng,
         active (đợt chứa ngày đang xem) thì nền vàng. Bấm chip = nhảy
         ngày đang xem tới ngày bắt đầu của đợt. */
      .promo-period-chip {
        cursor: pointer;
        transition: all 0.12s ease;
      }
      .promo-period-chip:hover {
        filter: brightness(1.1);
        transform: translateY(-1px);
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
      }
      .promo-period-chip:focus-visible {
        outline: 2px solid #ffc107;
        outline-offset: 2px;
      }
      .promo-period-chip:active {
        transform: translateY(0);
        box-shadow: none;
      }
      .promo-period-chip.promo-chip-active {
        background: #ffc107 !important;
        border-color: #ffc107 !important;
        color: #212529 !important;
        font-weight: 700;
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
      .promo-review-backdrop {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.55);
        z-index: 2000;
        display: flex;
        align-items: flex-start;
        justify-content: center;
        overflow: hidden;
        padding: 24px 12px;
      }
      .promo-review-card {
        width: min(1060px, 96vw);
        max-height: calc(100vh - 48px);
      }
      .promo-review-card > .card-header,
      .promo-review-card > .card-footer {
        flex-shrink: 0;
      }
      .promo-review-card > .card-body {
        overflow-y: auto;
        min-height: 0;
      }
      .promo-totals-line {
        background: #fff3cd;
        color: #664d03;
        border: 1px solid #ffecb5;
        border-radius: 6px;
        padding: 6px 10px;
        font-size: 0.85rem;
        margin-bottom: 8px;
      }
      :host-context([data-bs-theme="dark"]) .promo-totals-line {
        background: rgba(255, 193, 7, 0.14);
        color: #ffda6a;
        border-color: rgba(255, 193, 7, 0.35);
      }
      /* Nút thao tác từng dòng: icon to + tooltip tự vẽ hiện ngay khi
         hover (tooltip nằm phía trái nút để không bị khung bảng cắt). */
      .promo-act {
        position: relative;
        font-size: 16.5px;
        line-height: 1.25;
        padding: 5px 9px;
      }
      .promo-act::after {
        content: attr(data-tip);
        position: absolute;
        right: calc(100% + 8px);
        top: 50%;
        transform: translateY(-50%);
        background: #0d172d;
        color: #fff;
        border: 1px solid rgba(255, 255, 255, 0.35);
        padding: 3px 9px;
        border-radius: 6px;
        font-size: 12.5px;
        font-weight: 400;
        white-space: nowrap;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.12s ease;
        z-index: 40;
      }
      .promo-act:hover::after {
        opacity: 1;
      }
      .promo-row-out td {
        background: rgba(214, 57, 57, 0.07);
      }
      /* Nhóm chương trình dạng accordion: các panel xếp chồng, chung viền,
         bấm đầu panel (hoặc nút mũi tên) để thu/mở bảng. */
      .promo-accordion {
        border: 1px solid var(--bs-border-color, #dee2e6);
        border-radius: 10px;
        overflow: hidden;
      }
      .promo-accordion .promo-panel {
        border: 0;
        border-radius: 0;
        box-shadow: none;
        margin: 0;
      }
      .promo-accordion .promo-panel + .promo-panel {
        border-top: 1px solid var(--bs-border-color, #dee2e6);
      }
      .promo-collapse-btn {
        flex-shrink: 0;
        width: 34px;
        height: 34px;
        border-radius: 50%;
        border: 1.5px solid rgba(255, 255, 255, 0.7);
        background: transparent;
        color: #fff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
      }
      .promo-collapse-btn:hover {
        background: rgba(255, 255, 255, 0.16);
      }
      .promo-chevron {
        display: inline-block;
        font-size: 16px;
        font-weight: 700;
        line-height: 1;
        transform: rotate(90deg);
        transition: transform 0.25s ease;
      }
      .promo-chevron-closed {
        transform: rotate(0deg);
      }
      .promo-table {
        table-layout: fixed;
      }
      .promo-table td {
        overflow-wrap: break-word;
      }
      /* CSS toàn cục của app ép chữ badge thành màu xám — trên nền xanh/đỏ
         thì không đọc được ở cả theme sáng lẫn tối. Ép lại chữ trắng cho các
         badge nền đậm của trang này. */
      .badge.bg-success,
      .badge.bg-primary,
      .badge.bg-danger,
      .badge.bg-secondary {
        color: #fff !important;
      }
      .promo-edit-form {
        background: #fff8e1;
        border: 1px dashed #e0a800;
        border-radius: 8px;
        padding: 10px 12px;
      }
      .promo-pos-panel {
        background: #f4f6fb;
        border: 1px solid #dee2e6;
        border-radius: 12px;
        padding: 12px 14px;
        max-height: 430px;
        overflow-y: auto;
      }
      :host-context([data-bs-theme="dark"]) .promo-pos-panel {
        background: #131f38;
        border-color: rgba(255, 255, 255, 0.16);
      }
      .promo-pos-item {
        background: #fff;
        border: 1px solid #dee2e6;
        border-radius: 10px;
        padding: 8px 12px;
        margin-bottom: 8px;
        box-shadow: 0 1px 2px rgba(13, 23, 45, 0.08);
      }
      :host-context([data-bs-theme="dark"]) .promo-pos-item {
        background: #1c2c4b;
        border-color: rgba(255, 255, 255, 0.14);
        box-shadow: none;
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
  /** Lọc các dòng quà theo khoảng ngày (rỗng = không lọc). */
  filterFrom = "";
  filterTo = "";

  /** Quản lí theo nhà: danh sách shop của tài khoản + dữ liệu riêng từng shop. */
  shops: { code: string; label: string }[] = [];
  selectedShop = "";
  shopBooks: Record<string, PromoWorkbook | null> = {};
  shopSummaries: {
    code: string;
    label: string;
    hasData: boolean;
    programs: number;
    importedAt: string;
  }[] = [];

  /** Xem theo ngày: trạng thái + lịch của mọi chương trình tính theo ngày này. */
  viewDate = "";
  programStatuses: PromoStatus[] = [];
  periodChipsList: PromoPeriodChip[][] = [];
  periodFallbackList: boolean[] = [];

  /** Import review: dữ liệu đã đọc nhưng CHƯA áp dụng, chờ người dùng OK. */
  review: PromoWorkbook | null = null;
  reviewTarget = "";
  reviewFileShop = "";
  reviewWarnings: string[] = [];
  reviewRows = 0;
  reviewAccounting = 0;

  /** Chỉnh sửa: index chương trình đang sửa + cờ sửa thông tin đầu sheet. */
  editingProgram: number | null = null;
  editInfo = false;
  /** Dòng quà đang được sửa tại chỗ (chỉ một dòng tại một thời điểm). */
  editingRow: unknown[] | null = null;
  /** Các chương trình đang thu gọn bảng (chỉ còn hiện phần đầu thẻ). */
  collapsedPrograms = new Set<PromoProgram>();
  /** Các bảng đang bật lọc chỉ hiện dòng hết quà. */
  outFilterPrograms = new Set<PromoProgram>();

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
    this.viewDate = this.todayISO();
    this.shops = this.loadShops();
    this.shopBooks = this.loadBooks();
    // Bổ sung vào danh sách chọn các shop đã có dữ liệu lưu nhưng không nằm
    // trong phiên đăng nhập (ví dụ dữ liệu mẫu của NT25), rồi mặc định mở
    // vào một nhà ĐÃ có dữ liệu để mở trang là thấy ngay.
    for (const code of Object.keys(this.shopBooks)) {
      if (
        PROMO_SHOP_CODES.includes(code) &&
        !this.shops.some((x) => x.code === code)
      ) {
        this.shops.push({ code, label: this.shopLabel(code) });
      }
    }
    this.shops.sort((a, b) => a.code.localeCompare(b.code));
    const withData = this.shops.filter((x) => this.shopBooks[x.code]);
    this.selectedShop =
      withData.find((x) => x.code === "SHOP0025")?.code ??
      withData[0]?.code ??
      this.shops.find((x) => x.code === "SHOP0025")?.code ??
      this.shops[0]?.code ??
      "SHOP0025";
    this.data = this.shopBooks[this.selectedShop] ?? null;
    this.refreshDerived();
  }

  /** Danh sách shop lấy từ phiên đăng nhập (ShopLst); không có thì dùng 3 nhà quen thuộc. */
  private loadShops(): { code: string; label: string }[] {
    try {
      const raw = localStorage.getItem("upharma_session");
      const lst = raw
        ? (JSON.parse(raw)?.session?.UserInfo?.ShopLst as
            | { ShopCode?: string }[]
            | undefined)
        : undefined;
      if (Array.isArray(lst) && lst.length) {
        const codes = lst
          .map((x) => String(x.ShopCode || ""))
          .filter((code) => PROMO_SHOP_CODES.includes(code))
          .sort();
        if (codes.length) {
          return codes.map((code) => ({ code, label: this.shopLabel(code) }));
        }
      }
    } catch {
      /* ignore */
    }
    return PROMO_SHOP_CODES.map((code) => ({
      code,
      label: this.shopLabel(code),
    }));
  }

  private shopLabel(code: string): string {
    const digits = code.replace(/\D/g, "").replace(/^0+/, "");
    return "NT" + (digits || code);
  }

  get selectedShopLabel(): string {
    return this.shops.find((x) => x.code === this.selectedShop)?.label ?? this.selectedShop;
  }

  /**
   * Nạp dữ liệu theo nhà (key v2). Chưa có v2 thì chuyển dữ liệu v1 cũ (nếu
   * có) sang cho NT25; chưa từng xoá thì nạp sẵn dữ liệu mẫu cho NT25.
   */
  private loadBooks(): Record<string, PromoWorkbook | null> {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_V2);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, PromoWorkbook | null>;
        for (const k of Object.keys(parsed)) {
          if (parsed[k]) parsed[k] = normalizeBook(parsed[k] as PromoWorkbook);
        }
        return parsed;
      }
    } catch {
      /* ignore */
    }
    try {
      const v1 = localStorage.getItem(STORAGE_KEY);
      if (v1) {
        return { SHOP0025: normalizeBook(JSON.parse(v1) as PromoWorkbook) };
      }
      if (localStorage.getItem(CLEARED_KEY) === "1") return { SHOP0025: null };
    } catch {
      /* ignore */
    }
    return {
      SHOP0025: normalizeBook(
        JSON.parse(JSON.stringify(PROMO_SAMPLE_DATA)) as PromoWorkbook,
      ),
    };
  }

  private saveBooks(): void {
    try {
      localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(this.shopBooks));
    } catch {
      /* ignore */
    }
  }

  selectShop(code: string): void {
    if (code === this.selectedShop) return;
    this.selectedShop = code;
    this.data = this.shopBooks[code] ?? null;
    this.editingProgram = null;
    this.editInfo = false;
    this.query = "";
    this.notice = "";
    this.error = "";
    this.refreshDerived();
  }

  setViewDate(value: string): void {
    if (!value) return;
    this.viewDate = value;
    this.refreshDerived();
  }

  backToToday(): void {
    this.setViewDate(this.todayISO());
  }

  private todayISO(): string {
    const d = new Date();
    const p2 = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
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
    lines: { form: string; code: string; name: string; unit: string; row: unknown[] }[];
  }[] {
    const tCol = this.thresholdCol(p);
    const formCol = this.colByHeader(p, /hình thức/i);
    const codeCol = this.colByHeader(p, /mã hàng/i);
    const nameCol = this.colByHeader(p, /tên sản phẩm/i);
    const unitCol = this.colByHeader(p, /đvt/i);
    const tiers: {
      threshold: number;
      lines: { form: string; code: string; name: string; unit: string; row: unknown[] }[];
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
        row,
      });
    }
    return tiers;
  }

  /** Khoảng áp dụng hiệu lực: lịch riêng của chương trình, trống thì theo kỳ chung của file. */
  private effectivePeriods(p: PromoProgram): { from: string; to: string }[] {
    if (p.periods && p.periods.length) return p.periods;
    return this.data ? parseDateRanges(this.data.period) : [];
  }

  /** Trạng thái của một chương trình tại một ngày (ISO). */
  private statusOn(p: PromoProgram, dateISO: string): PromoStatus {
    const ranges = this.effectivePeriods(p);
    if (!ranges.length) return "active";
    if (ranges.some((r) => r.from <= dateISO && dateISO <= r.to)) return "active";
    if (ranges.every((r) => dateISO > r.to)) return "expired";
    return "upcoming";
  }

  statusLabel(status: PromoStatus): string {
    switch (status) {
      case "active":
        return "🟢 Đang chạy";
      case "upcoming":
        return "🕐 Sắp tới / Tạm nghỉ";
      case "expired":
        return "⛔ Đã hết hạn";
    }
  }

  statusClass(status: PromoStatus): string {
    switch (status) {
      case "active":
        return "bg-success";
      case "upcoming":
        return "bg-warning text-dark";
      case "expired":
        return "bg-secondary";
    }
  }

  fmtDateVN(iso: string): string {
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
  }

  fmtViewDate(): string {
    return this.fmtDateVN(this.viewDate);
  }

  /**
   * Tính lại mọi dữ liệu phái sinh cho template: trạng thái theo ngày đang
   * xem, sắp xếp chương trình (đang chạy lên đầu, hết hạn/hết quà xuống
   * cuối), nhãn lịch áp dụng, tổng quan từng nhà và kết quả giỏ hàng.
   * Đang sửa một chương trình thì không sắp xếp lại (tránh nhảy thẻ).
   */
  refreshDerived(): void {
    this.shopSummaries = this.shops.map((sh) => {
      const b = this.shopBooks[sh.code];
      return {
        code: sh.code,
        label: sh.label,
        hasData: !!b,
        programs: b ? b.programs.length : 0,
        importedAt: b ? b.importedAt : "",
      };
    });
    if (this.data) {
      const withStatus = this.data.programs.map((p) => ({
        p,
        status: this.statusOn(p, this.viewDate),
      }));
      if (this.editingProgram === null) {
        const rank: Record<PromoStatus, number> = {
          active: 0,
          upcoming: 1,
          expired: 2,
        };
        withStatus.sort((x, y) => rank[x.status] - rank[y.status]);
        this.data.programs = withStatus.map((x) => x.p);
      }
      this.programStatuses = withStatus.map((x) => x.status);
      this.periodChipsList = this.data.programs.map((p) => {
        const ranges = this.effectivePeriods(p);
        return ranges.length
          ? ranges.map((r) => ({
              label: `${this.fmtDateVN(r.from)} – ${this.fmtDateVN(r.to)}`,
              from: r.from,
              to: r.to,
              active: r.from <= this.viewDate && this.viewDate <= r.to,
            }))
          : [{ label: "Suốt kỳ áp dụng", from: null, to: null, active: false }];
      });
      this.periodFallbackList = this.data.programs.map(
        (p) => !(p.periods && p.periods.length),
      );
    } else {
      this.programStatuses = [];
      this.periodChipsList = [];
      this.periodFallbackList = [];
    }
    this.refreshSimulator();
  }

  /** Các chương trình bậc tiền ĐANG CHẠY ở ngày đang xem — giỏ POS chỉ tính các chương trình này. */
  private activeTierPrograms(): PromoProgram[] {
    if (!this.data) return [];
    return this.tierPrograms().filter((p) => {
      const i = this.data ? this.data.programs.indexOf(p) : -1;
      return this.programStatuses[i] === "active";
    });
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
    for (const p of this.activeTierPrograms()) {
      const basis: "order" | "hs" = /hs1|hệ số/i.test(p.headers[this.thresholdCol(p)])
        ? "hs"
        : "order";
      const amount = basis === "hs" ? this.cartHs1 || 0 : this.cartTotal || 0;
      for (const tier of this.tiersOf(p)) {
        if (tier.threshold > amount) continue;
        for (const line of tier.lines) {
          if (!this.rowCountsOn(p, line.row)) continue;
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
    for (const p of this.activeTierPrograms()) {
      const basis: "order" | "hs" = /hs1|hệ số/i.test(p.headers[this.thresholdCol(p)])
        ? "hs"
        : "order";
      const amount = basis === "hs" ? this.cartHs1 || 0 : this.cartTotal || 0;
      for (const tier of this.tiersOf(p)) {
        if (tier.threshold > amount) continue;
        for (const line of tier.lines) {
          if (!this.rowCountsOn(p, line.row)) continue;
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
    for (const p of this.activeTierPrograms()) {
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

  /** Bề rộng gợi ý cho các cột hẹp quen thuộc (ĐVT, SL, Giá Set...) để bảng
   *  không bị kéo giãn quá mức trên màn hình rộng. */
  colWidth(h: string): string {
    const t = (h || "").trim().toLowerCase();
    if (t === "stt") return "52px";
    if (t === "đvt") return "62px";
    if (t === "sl" || t === "sl tặng" || t === "sl quà") return "52px";
    if (/giá set/.test(t)) return "104px";
    if (/hạch toán|thành tiền/.test(t)) return "112px";
    if (/giá trị km/.test(t)) return "104px";
    if (/xác suất/.test(t)) return "88px";
    if (/giá trị.*từ/.test(t)) return "128px";
    return "";
  }

  visibleRows(p: PromoProgram): unknown[][] {
    // Đang sửa chương trình nào thì luôn hiện đủ dòng của nó (bỏ qua bộ lọc)
    if (this.data && this.editingProgram === this.data.programs.indexOf(p)) {
      return p.rows;
    }
    let rows = p.rows;
    const q = this.query.trim().toLowerCase();
    if (q) {
      rows = rows.filter((row) =>
        row.some((c) => c != null && String(c).toLowerCase().includes(q)),
      );
    }
    if (this.outFilterPrograms.has(p)) {
      rows = rows.filter((row) => this.isRowOut(p, row));
    }
    if (this.filterFrom || this.filterTo) {
      rows = rows.filter((row) => this.rowIntersectsFilter(p, row));
    }
    return rows;
  }

  /** Dòng quà có lịch áp dụng giao với khoảng ngày đang lọc không. Dòng có
   *  lịch riêng thì xét lịch riêng; không có thì xét lịch của chương trình. */
  private rowIntersectsFilter(p: PromoProgram, row: unknown[]): boolean {
    const from = this.filterFrom || "0000-01-01";
    const to = this.filterTo || "9999-12-31";
    const meta = this.metaOf(p, row);
    if (meta.from || meta.to) {
      const rf = meta.from || "0000-01-01";
      const rt = meta.to || "9999-12-31";
      return rf <= to && rt >= from;
    }
    const ranges = this.effectivePeriods(p);
    if (!ranges.length) return true;
    return ranges.some((r) => r.from <= to && r.to >= from);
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

  // ---------- Theo từng dòng quà: hết quà riêng + ngày áp dụng riêng ----------

  /** Meta của một dòng (tạo mới nếu chưa có). */
  metaOf(p: PromoProgram, row: unknown[]): PromoRowMeta {
    const i = p.rows.indexOf(row);
    if (i < 0) return {};
    if (!Array.isArray(p.rowMeta)) p.rowMeta = [];
    if (!p.rowMeta[i]) p.rowMeta[i] = {};
    return p.rowMeta[i];
  }

  isRowOut(p: PromoProgram, row: unknown[]): boolean {
    return !!this.metaOf(p, row).out;
  }

  toggleRowOut(p: PromoProgram, row: unknown[]): void {
    const meta = this.metaOf(p, row);
    meta.out = !meta.out;
    this.persist();
  }

  isRowEditing(row: unknown[]): boolean {
    return this.editingRow === row;
  }

  toggleRowEdit(row: unknown[]): void {
    this.editingRow = this.editingRow === row ? null : row;
  }

  /** Nhãn khoảng ngày riêng của dòng, "" nếu áp dụng mọi ngày. */
  rowDateLabel(p: PromoProgram, row: unknown[]): string {
    const meta = this.metaOf(p, row);
    if (meta.from && meta.to) return `${this.fmtDateVN(meta.from)} – ${this.fmtDateVN(meta.to)}`;
    if (meta.from) return `Từ ${this.fmtDateVN(meta.from)}`;
    if (meta.to) return `Đến ${this.fmtDateVN(meta.to)}`;
    return "";
  }

  setRowDate(
    p: PromoProgram,
    row: unknown[],
    field: "from" | "to",
    value: string,
  ): void {
    this.metaOf(p, row)[field] = value || undefined;
    this.persist();
  }

  /** Dòng quà có được tính ở POS vào ngày đang xem không (hết quà / ngoài lịch riêng thì không). */
  private rowCountsOn(p: PromoProgram, row: unknown[]): boolean {
    const meta = this.metaOf(p, row);
    if (meta.out) return false;
    if (meta.from && this.viewDate < meta.from) return false;
    if (meta.to && this.viewDate > meta.to) return false;
    return true;
  }

  // ---------- Chỉnh sửa (tự lưu vào localStorage sau mỗi thay đổi) ----------

  private persist(): void {
    this.shopBooks[this.selectedShop] = this.data;
    this.saveBooks();
    this.refreshDerived();
  }

  toggleEdit(i: number): void {
    this.editingProgram = this.editingProgram === i ? null : i;
    if (this.editingProgram === null) this.refreshDerived();
  }

  /** Đánh dấu / mở lại trạng thái hết quà của một chương trình. */
  isCollapsed(p: PromoProgram): boolean {
    return this.collapsedPrograms.has(p);
  }

  toggleCollapse(p: PromoProgram): void {
    if (this.collapsedPrograms.has(p)) {
      this.collapsedPrograms.delete(p);
    } else {
      this.collapsedPrograms.add(p);
    }
  }

  /** Lọc "hết quà" của TỪNG BẢNG: bật thì bảng chỉ hiện các dòng đã đánh
   *  dấu hết quà (nút 📦 ở cột Action của từng dòng). */
  isOutFilterOn(p: PromoProgram): boolean {
    return this.outFilterPrograms.has(p);
  }

  /** Bấm vào chip khoảng ngày: nhảy ngày đang xem tới ngày bắt đầu đợt đó. */
  viewPeriod(chip: PromoPeriodChip): void {
    if (!chip.from) return;
    this.viewDate = chip.from;
    this.refreshDerived();
  }

  toggleOutFilter(p: PromoProgram): void {
    if (this.outFilterPrograms.has(p)) {
      this.outFilterPrograms.delete(p);
    } else {
      this.outFilterPrograms.add(p);
    }
  }

  addPeriod(p: PromoProgram): void {
    p.periods.push({ from: this.viewDate, to: this.viewDate });
    this.persist();
  }

  removePeriod(p: PromoProgram, i: number): void {
    p.periods.splice(i, 1);
    this.persist();
  }

  setPeriodField(
    p: PromoProgram,
    i: number,
    field: "from" | "to",
    value: string,
  ): void {
    if (!value) return;
    p.periods[i][field] = value;
    this.persist();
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
    if (!Array.isArray(p.rowMeta)) p.rowMeta = [];
    p.rowMeta.push({});
    this.persist();
  }

  deleteRow(p: PromoProgram, row: unknown[]): void {
    const i = p.rows.indexOf(row);
    if (i >= 0) {
      p.rows.splice(i, 1);
      if (Array.isArray(p.rowMeta)) p.rowMeta.splice(i, 1);
    }
    if (this.editingRow === row) this.editingRow = null;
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


  deleteProgram(i: number): void {
    if (!this.data) return;
    this.data.programs.splice(i, 1);
    this.editingProgram = null;
    this.persist();
  }

  clearData(): void {
    this.shopBooks[this.selectedShop] = null;
    this.data = null;
    this.editingProgram = null;
    this.editInfo = false;
    this.query = "";
    this.error = "";
    this.notice = "";
    this.saveBooks();
    this.refreshDerived();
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
      // KHÔNG áp dụng ngay: mở màn hình review để người dùng kiểm tra trước.
      // Dữ liệu hiện tại của các nhà vẫn nguyên vẹn cho tới khi bấm OK.
      this.review = parsed;
      this.reviewFileShop = detectShopCode(parsed.shop, this.shops);
      this.reviewTarget = this.reviewFileShop || this.selectedShop;
      this.reviewRows = parsed.programs.reduce((n, x) => n + x.rows.length, 0);
      this.reviewAccounting = parsed.programs.reduce(
        (n, x) => n + this.programAccounting(x),
        0,
      );
      this.reviewWarnings = this.buildReviewWarnings(parsed);
    } catch (e) {
      this.error = `Không đọc được file Excel: ${e instanceof Error ? e.message : e}`;
    } finally {
      this.importing = false;
    }
  }

  /** Các điểm bất thường cần người dùng để ý khi review file mới đọc. */
  private buildReviewWarnings(book: PromoWorkbook): string[] {
    const warnings: string[] = [];
    const numOf = (title: string) => {
      const m = title.match(/chương trình\s*(\d+)/i);
      return m ? m[1] : "";
    };
    const byNum = new Map<string, number>();
    for (const p of book.programs) {
      const n = numOf(p.title);
      if (n) byNum.set(n, (byNum.get(n) || 0) + 1);
    }
    for (const [n, count] of byNum) {
      if (count > 1) {
        warnings.push(
          `Có ${count} chương trình cùng mang số ${n} — kiểm tra lại đánh số trong file.`,
        );
      }
    }
    for (const p of book.programs) {
      if (!p.headers.length) {
        warnings.push(`"${p.title}" — không nhận diện được bảng dữ liệu (không thấy dòng tiêu đề STT).`);
        continue;
      }
      if (!p.rows.length) {
        warnings.push(`"${p.title}" — không có dòng quà nào.`);
      }
      if (p.time && !p.periods.length) {
        warnings.push(
          `"${p.title}" — không đọc được khoảng ngày từ cột Thời gian ("${p.time}"), sẽ chạy theo kỳ áp dụng chung.`,
        );
      }
      if (this.thresholdCol(p) >= 0) {
        if (!p.name) {
          warnings.push(
            `"${p.title}" — chưa có Tên CT; khi hiển thị ở POS sẽ mượn tên của chương trình đầu tiên có tên.`,
          );
        }
        const codeCol = this.colByHeader(p, /mã hàng/i);
        const nameCol = this.colByHeader(p, /tên sản phẩm/i);
        let noCode = 0;
        for (const row of p.rows) {
          const code = codeCol >= 0 ? String(row[codeCol] ?? "").trim() : "";
          const name = nameCol >= 0 ? String(row[nameCol] ?? "").trim() : "";
          if (!code && name) noCode++;
        }
        if (noCode) {
          warnings.push(
            `"${p.title}" — có ${noCode} dòng quà không có mã hàng (vẫn hiển thị theo tên).`,
          );
        }
      }
    }
    return warnings;
  }

  /** OK ở màn hình review: ghi dữ liệu vào nhà đích và chuyển sang nhà đó. */
  applyReview(): void {
    if (!this.review) return;
    const book = this.review;
    const target = this.reviewTarget || this.selectedShop;
    this.shopBooks[target] = book;
    this.selectedShop = target;
    this.data = book;
    this.review = null;
    this.editingProgram = null;
    this.editInfo = false;
    this.query = "";
    this.error = "";
    this.saveBooks();
    this.refreshDerived();
    const label =
      this.shops.find((x) => x.code === target)?.label ?? target;
    this.notice = `Đã áp dụng ${book.programs.length} chương trình cho ${label} (file ${book.fileName}).`;
  }

  /** Huỷ ở màn hình review: vứt dữ liệu vừa đọc, dữ liệu các nhà giữ nguyên. */
  cancelReview(): void {
    this.review = null;
  }

  /** Nhãn của một shop theo mã (NT25...). */
  shopLabelOf(code: string): string {
    return this.shops.find((x) => x.code === code)?.label ?? code;
  }

  /** Dữ liệu hiện có của nhà đích đang chọn ở màn hình review (để báo sẽ thay thế). */
  reviewTargetBook(): PromoWorkbook | null {
    return this.shopBooks[this.reviewTarget] ?? null;
  }
}

/** Ghép ngày/tháng/năm thành chuỗi ISO, sai ngày (31/02...) thì trả "". */
function isoDate(d: string, m: string, y: string): string {
  const dd = Number(d);
  const mm = Number(m);
  const yy = Number(y);
  if (!dd || !mm || !yy || mm < 1 || mm > 12 || dd < 1 || dd > 31) return "";
  const dt = new Date(yy, mm - 1, dd);
  if (dt.getFullYear() !== yy || dt.getMonth() !== mm - 1 || dt.getDate() !== dd) return "";
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${yy}-${p2(mm)}-${p2(dd)}`;
}

/**
 * Đọc các khoảng ngày "dd/mm[/yyyy] - dd/mm[/yyyy]" trong một chuỗi, ví dụ
 * "05/12-12/12/2026 và 24/12-03/01/2026". Năm thiếu được mượn từ đầu còn lại;
 * nếu ngày đầu > ngày cuối thì có 2 cách hiểu (mùa kết thúc ở năm sau / đợt
 * chạy sang năm sau) — ưu tiên cách hiểu TRÙNG với khoảng ngữ cảnh (kỳ áp
 * dụng chung của file) nếu có, không có ngữ cảnh thì hiểu theo mùa.
 */
export function parseDateRanges(
  text: string,
  context?: { from: string; to: string }[],
): { from: string; to: string }[] {
  if (!text) return [];
  const norm = String(text).replace(/đến/gi, "-").replace(/ngày/gi, " ");
  const re = /(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\s*-\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/g;
  const out: { from: string; to: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(norm)) !== null) {
    const year = m[3] || m[6] || String(new Date().getFullYear());
    let from = isoDate(m[1], m[2], year);
    let to = isoDate(m[4], m[5], year);
    if (!from || !to) continue;
    if (from > to) {
      // Ngày đầu > ngày cuối: hoặc mùa bắt đầu từ năm trước (năm ghi ở cuối
      // thuộc về ngày kết thúc), hoặc đợt chạy sang năm sau (năm ghi ở cuối
      // thuộc về ngày bắt đầu — kiểu "24/12-03/01/2026"). Cả hai đều có thể.
      const prevYear = String(Number(year) - 1);
      const nextYear = String(Number(year) + 1);
      const candA = { from: isoDate(m[1], m[2], prevYear) || from, to };
      const candB = { from, to: isoDate(m[4], m[5], nextYear) || to };
      const overlaps = (c: { from: string; to: string }) =>
        (context || []).some((r) => c.from <= r.to && c.to >= r.from);
      const pick =
        context && context.length
          ? overlaps(candB)
            ? candB
            : overlaps(candA)
              ? candA
              : candB
          : candA;
      from = pick.from;
      to = pick.to;
    }
    if (from && to && from <= to) out.push({ from, to });
  }
  return out;
}

/** Suy mã shop (SHOP0025...) từ dòng tên nhà trong file, khớp với danh sách shop. */
function detectShopCode(
  shopText: string,
  shops: { code: string }[],
): string {
  const digits = String(shopText || "").match(/(\d+)\s*$/);
  if (!digits) return "";
  const code = "SHOP" + digits[1].padStart(4, "0");
  return shops.some((x) => x.code === code) ? code : "";
}

/** Đảm bảo mọi chương trình đều có periods (dữ liệu cũ/mẫu chưa có thì đọc từ cột Thời gian). */
function normalizeBook(book: PromoWorkbook): PromoWorkbook {
  const context = parseDateRanges(book.period);
  for (const p of book.programs) {
    if (!Array.isArray(p.periods)) {
      p.periods = parseDateRanges(p.time, context);
    }
    if (!Array.isArray(p.rowMeta)) p.rowMeta = [];
    p.rowMeta = p.rows.map((_, i) => p.rowMeta[i] ?? {});
  }
  return book;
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
        periods: [],
        rowMeta: [],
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
  // Lịch áp dụng của từng chương trình: đọc từ cột Thời gian, lấy kỳ áp dụng
  // chung của file làm ngữ cảnh chọn năm cho các khoảng qua năm mới.
  const context = parseDateRanges(book.period);
  for (const p of book.programs) {
    p.periods = parseDateRanges(p.time, context);
    p.rowMeta = p.rows.map((_, i) => p.rowMeta[i] ?? {});
  }
  return book;
}
