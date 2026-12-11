import { CommonModule, Location } from "@angular/common";
import { Component, ElementRef, HostListener, OnInit, ViewChild } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { normalizeFilterText, normalizeInventoryRow, parseNumericValue } from "../inventory-utils";
import { ExcelExportService } from "../shared/services/excel-export.service";
import { StaffAuthService } from "../staff-auth.service";
import {
  CountDraft,
  CountDraftItem,
  CountSubmission,
  FinalReview,
  ShopCatalogIndexEntry,
  StaffCountService,
  StockSnapshot,
} from "../staff-count.service";
import { LoginResponse, RawRecord, ResourceResponse, ShopInfo, UpharmaService } from "../upharma.service";
import { onTabReattach } from "../tab-reuse.strategy";
import { NoTapZoomDirective } from "./no-tap-zoom.directive";

interface CountProduct {
  code: string;
  name: string;
  unit: string;
  expectedQuantity: number;
  unitPrice: number;
  countedQuantity: number | null;
  /** Staff mode only: product found on the shelf but absent from the shop catalog. */
  outsideCatalog?: boolean;
}

export interface CalendarCell {
  dayNumber: number;
  dateStr: string;
  isCurrentMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  isInRange: boolean;
  isRangeStart: boolean;
  isRangeEnd: boolean;
  hasSubmissions: boolean;
  submissions: CountSubmission[];
}

/** One row of a single staff sheet in the manager review (manager mode only). */
interface SheetRow {
  code: string;
  name: string;
  unit: string;
  expectedQuantity: number | null;
  /** The count of the staff member whose sheet is being viewed. */
  countedQuantity: number;
  /** Unit price from the inventory catalog; 0 when unknown (money difference not shown). */
  unitPrice: number;
  /** Same-day counts of the same product by OTHER staff, shown for reference. */
  otherCounts: { staffName: string; quantity: number }[];
}

interface DaySummaryRow {
  code: string;
  name: string;
  unit: string;
  expectedQuantity: number | null;
  /** One entry per staff member (aligned with daySummaryStaff); null = that person did not count the code. */
  counts: (number | null)[];
  /** Sum of every staff member's count of this code (latest sheet per person). */
  totalCounted: number;
  difference: number | null;
  /** Unit price from the inventory catalog; 0 when unknown. */
  unitPrice: number;
  /** Money value of the total difference; null when quantity or price is unknown. */
  differenceAmount: number | null;
  /** How many staff members counted this code that day (>1 = counted more than once). */
  counterCount: number;
}

/** One product counted by two or more staff members on the reviewed day. */
interface DuplicateRow {
  code: string;
  name: string;
  unit: string;
  expectedQuantity: number | null;
  /** Every staff member who counted this code in the selected period, with their summed count over all their sheets. */
  counts: { staffName: string; quantity: number }[];
  /** True when every counter arrived at the same quantity. */
  agrees: boolean;
  /** Largest gap between two counters (0 when they agree). */
  spread: number;
}

interface CountSession {
  id: string;
  shopCode: string;
  shopName: string;
  status: "counting" | "completed";
  productSelection: "selected";
  createdAt: number;
  completedAt?: number;
  products: CountProduct[];
  /** Staff mode: when the finished sheet was submitted to the manager. */
  submittedAt?: number;
  /** Staff mode: finished but the submission has not reached the server yet. */
  submitPending?: boolean;
  /**
   * Staff mode: system stock per counted code, captured the moment the
   * sheet was completed and frozen into the submission so the manager's
   * comparison never drifts. Never rendered in staff mode (blind count).
   */
  capturedStock?: Record<string, { q: number; p: number }>;
  stockCapturedAt?: number;
}

interface InventoryCacheRecord {
  cacheKey: string;
  data: ResourceResponse;
  savedAt?: number;
}

@Component({
  selector: "app-inventory-count",
  standalone: true,
  imports: [CommonModule, FormsModule, NoTapZoomDirective],
  templateUrl: "./inventory-count.component.html",
  styleUrl: "./inventory-count.component.css",
})
export class InventoryCountComponent implements OnInit {
  @ViewChild("searchInput") private searchInput?: ElementRef<HTMLInputElement>;
  @ViewChild("quantityInput") private quantityInput?: ElementRef<HTMLInputElement>;

  shops: ShopInfo[] = [];
  selectedShopCode = "";
  sessions: CountSession[] = [];
  currentSession: CountSession | null = null;
  editingCompletedSession = false;
  catalogProducts: CountProduct[] = [];
  products: CountProduct[] = [];
  activeProduct: CountProduct | null = null;
  searchText = "";
  codePadOpen = false;
  codePadError = "";
  countedQuantityInput = "";
  currentTab: "count" | "results" = "count";
  userName = "";
  userEmail = "";
  userId = 0;
  loading = false;
  saving = false;
  exporting = false;
  errorMessage = "";
  noticeMessage = "";
  catalogStatus = "";

  // Staff (inventory counter) mode: slim catalog, blind counting, submission.
  staffMode = false;
  private staffUid = "";
  private extraCatalogProducts: CountProduct[] = [];

  // Server-draft mirror (staff mode): every saved count is pushed to
  // count_drafts the moment it is saved, so a Safari reload or a discarded
  // tab can no longer lose it. Ops carry their session identity so a flush
  // still targets the right draft after the user switches sessions.
  private draftQueue = new Map<string, { sessionId: string; shopCode: string; type: "put" | "delete"; item?: CountDraftItem }>();
  private draftFlushing = false;
  private wipSyncTimer: ReturnType<typeof setTimeout> | null = null;
  /** The count saved most recently, shown as a confirmation strip on the code pad. */
  lastCounted: { code: string; qty: number; updated: boolean } | null = null;
  /** Outcome of the latest "Hoàn thành & nộp", shown as a result modal (staff mode). */
  submitResult: {
    sessionId: string;
    state: "sending" | "sent" | "pending";
    shopName: string;
    codes: number;
    totalQty: number;
    at: number;
  } | null = null;

  // Manager review of submitted staff counts (manager mode only).
  submissions: CountSubmission[] = [];
  submissionsLoading = false;
  submissionsError = "";
  reviewLoaded = false;
  /** Review is managed per day/range and per shop: one staff sheet at a time. */
  reviewDate: string = InventoryCountComponent.todayInputValue();
  reviewEndDate: string = InventoryCountComponent.todayInputValue();
  isDateRange = false;
  showCalendarPopup = false;
  calendarMode: "single" | "range" = "single";
  calendarYear = new Date().getFullYear();
  calendarMonth = new Date().getMonth() + 1;
  calendarCells: CalendarCell[] = [];
  calendarLoading = false;
  allShopSubmissions: CountSubmission[] = [];
  submissionsByDate: Record<string, CountSubmission[]> = {};
  recentCountDates: string[] = [];
  hoveredDate: string | null = null;
  hoveredQuickDate: string | null = null;
  openAbove = false;
  rangeClickStep: 0 | 1 = 0;
  daySubmissions: CountSubmission[] = [];
  selectedSubmission: CountSubmission | null = null;
  sheetRows: SheetRow[] = [];
  daySummaryRows: DaySummaryRow[] = [];
  /** Codes counted by 2+ staff on the reviewed day, disagreements first. */
  duplicateRows: DuplicateRow[] = [];
  daySummaryStaff: { uid: string; name: string }[] = [];
  /** Products with stock that no sheet of the loaded day counted (computed once per load, never in a template getter). */
  uncountedProducts: { code: string; name: string; unit: string; expectedQuantity: number }[] = [];
  /** First rows of uncountedProducts actually rendered; the full list goes to the Excel export. */
  uncountedPreview: { code: string; name: string; unit: string; expectedQuantity: number }[] = [];
  /** On-screen filters for the uncounted table (the Excel export always carries the full list). */
  uncountedCodeFilter = "";
  uncountedNameFilter = "";
  uncountedUnitFilter = "";
  uncountedMinQty: number | null = null;
  uncountedUnits: string[] = [];
  filteredUncountedCount = 0;
  uncountedFilterActive = false;
  /** Distinct product codes counted by any sheet of the loaded day. */
  countedCodeCount = 0;
  deletingSubmission = false;
  exportNotice = "";
  exportDialogOpen = false;
  exportChoices: { key: string; label: string; checked: boolean }[] = [];
  finalQuantities: Record<string, number | null> = {};
  savingReview = false;
  reviewNotice = "";
  /** Frozen end-of-day stock snapshots by `${shop}|${dateKey}`; null = that day has none. */
  private stockSnapshots = new Map<string, StockSnapshot | null>();
  /** Which stock the day summary compares against (precomputed label + state). */
  summaryStockLabel = "";
  summaryStockMissing = false;
  summaryBaselineDateKey = "";
  /** Which stock the open sheet compares against. */
  sheetStockLabel = "";
  sheetStockMissing = false;
  sheetDateKey = "";
  stampingStock = false;

  constructor(
    private readonly upharmaService: UpharmaService,
    private readonly excelExportService: ExcelExportService,
    private readonly staffAuthService: StaffAuthService,
    private readonly staffCountService: StaffCountService,
    private readonly router: Router,
    private readonly route: ActivatedRoute,
    private readonly location: Location,
  ) {}

  private detachTabReattach?: () => void;
  /** Id of the sheet mirrored in the ?phieu= query param, if any. */
  private sheetParamId: string | null = null;
  /** True when this component pushed the current ?phieu= history entry. */
  private pushedSheetParam = false;

  ngOnInit(): void {
    this.route.queryParamMap.subscribe((params) => {
      const id = params.get("phieu");
      if (id) {
        this.sheetParamId = id;
        this.trySelectSheetFromParam();
      } else {
        this.sheetParamId = null;
        this.pushedSheetParam = false;
        if (this.selectedSubmission) this.clearSheetSelection();
      }
    });
    this.detachTabReattach = onTabReattach("kiem-ke", () => this.revalidateOnTabReturn());
    void this.initialize();
  }

  ngOnDestroy(): void {
    this.detachTabReattach?.();
  }

  /**
   * Returned to this tab after a long absence: refresh the manager catalog
   * in the background and reload an open review. An in-progress counting
   * session is left completely alone.
   */
  private revalidateOnTabReturn(): void {
    if (this.staffMode || this.currentSession) return;
    try {
      const login = this.upharmaService.ensureLogin();
      void this.refreshManagerCatalogInBackground(login);
    } catch {
      // Not signed in as a manager: nothing to revalidate.
    }
    if (this.reviewLoaded) void this.loadSubmissions();
  }

  get shopName(): string {
    return this.shops.find((shop) => shop.ShopCode === this.selectedShopCode)?.ShopName || this.selectedShopCode;
  }

  get activeSession(): CountSession | null {
    return this.sessions.find(
      (session) => session.status === "counting" && session.shopCode === this.selectedShopCode,
    ) || null;
  }

  get canEditSession(): boolean {
    // Staff rule: once a count is completed it is final for the staff
    // member — the session opens as a view-only detail, never for editing.
    if (this.staffMode && this.currentSession?.status === "completed") return false;
    return this.currentSession?.status !== "completed" || this.editingCompletedSession;
  }

  get latestSessions(): CountSession[] {
    return this.sessions
      .filter((session) => session.shopCode === this.selectedShopCode)
      .sort((first, second) => second.createdAt - first.createdAt);
  }

  get completedCount(): number {
    return this.products.reduce((total, product) => total + (product.countedQuantity === null ? 0 : 1), 0);
  }

  get progressPercent(): number {
    return this.products.length ? Math.round((this.completedCount / this.products.length) * 100) : 0;
  }

  get countedProducts(): CountProduct[] {
    return this.products.filter((product) => product.countedQuantity !== null);
  }

  get pendingProducts(): CountProduct[] {
    return this.products.filter((product) => product.countedQuantity === null);
  }

  get discrepancyProducts(): CountProduct[] {
    return this.countedProducts.filter((product) => this.difference(product) !== 0);
  }

  // Search performance: this getter is read many times per change
  // detection pass (both lists, hints, the confirm logic), and the
  // searchable set is the whole shop catalog plus the global catalog
  // (~7,000 products). Recomputing the filter per read made every
  // keypad keystroke cost ~200ms on a phone. The normalized search
  // strings are now indexed ONCE per catalog load, the filter itself
  // is a cheap includes() scan with an early exit at 8 results, and
  // the result is cached per (query, catalog, mode).
  private searchIndex: { product: CountProduct; text: string; digits: string }[] = [];
  private searchIndexCatalog: CountProduct[] | null = null;
  private searchIndexExtra: CountProduct[] | null = null;
  private searchIndexStaffMode: boolean | null = null;
  private matchingCache: CountProduct[] = [];
  private matchingCacheQuery: string | null = null;
  private matchingCacheCatalog: CountProduct[] | null = null;
  private matchingCacheExtra: CountProduct[] | null = null;

  private ensureSearchIndex(): void {
    if (
      this.searchIndexCatalog === this.catalogProducts &&
      this.searchIndexExtra === this.extraCatalogProducts &&
      this.searchIndexStaffMode === this.staffMode
    ) {
      return;
    }
    // Staff may also add a product found on the shelf that the shop catalog
    // does not list (system stock zero) — those come from the global catalog.
    const searchable = this.staffMode
      ? [...this.catalogProducts, ...this.extraCatalogProducts]
      : this.catalogProducts;
    this.searchIndex = searchable.map((product) => ({
      product,
      text: normalizeFilterText(`${product.code} ${product.name}`),
      digits: product.code.replace(/\D/g, "").replace(/^0+/, ""),
    }));
    this.searchIndexCatalog = this.catalogProducts;
    this.searchIndexExtra = this.extraCatalogProducts;
    this.searchIndexStaffMode = this.staffMode;
  }

  get matchingProducts(): CountProduct[] {
    const query = normalizeFilterText(this.searchText);
    if (!query) return [];
    this.ensureSearchIndex();
    if (
      this.matchingCacheQuery === query &&
      this.matchingCacheCatalog === this.catalogProducts &&
      this.matchingCacheExtra === this.extraCatalogProducts
    ) {
      return this.matchingCache;
    }
    const queryDigits = query.replace(/\D/g, "");
    const wanted = queryDigits.replace(/^0+/, "");
    const results: CountProduct[] = [];
    for (const entry of this.searchIndex) {
      if (entry.text.includes(query)) {
        results.push(entry.product);
      } else if (
        // Staff often type only the number part of a code, or part of it:
        // compare digit-only forms with leading zeros stripped on both
        // sides, so "4787" and "84787" both surface code TH04787.
        queryDigits.length >= 2 &&
        entry.digits &&
        wanted &&
        (entry.digits.includes(wanted) || wanted.includes(entry.digits))
      ) {
        results.push(entry.product);
      }
      if (results.length >= 8) break;
    }
    this.matchingCache = results;
    this.matchingCacheQuery = query;
    this.matchingCacheCatalog = this.catalogProducts;
    this.matchingCacheExtra = this.extraCatalogProducts;
    return results;
  }

  trackByProductCode(_index: number, product: CountProduct): string {
    return product.code;
  }


  get countedTotalValue(): number {
    return this.countedProducts.reduce(
      (total, product) => total + (product.countedQuantity || 0) * product.unitPrice,
      0,
    );
  }

  get differenceTotalValue(): number {
    return this.countedProducts.reduce(
      (total, product) => total + this.difference(product) * product.unitPrice,
      0,
    );
  }

  async onShopChange(): Promise<void> {
    this.errorMessage = "";
    this.noticeMessage = "";
    this.reviewLoaded = false;
    this.submissions = [];
    this.daySubmissions = [];
    this.selectedSubmission = null;
    this.sheetRows = [];
    this.finalQuantities = {};
    this.submissionsError = "";
    this.reviewNotice = "";
    this.loadSavedSessions();
    await this.loadProductCatalog();
    if (!this.staffMode) {
      this.loadShopSubmissionsForCalendar();
    }
  }

  startSession(): void {
    if (!this.selectedShopCode || this.loading || this.catalogProducts.length === 0) return;
    const session: CountSession = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      shopCode: this.selectedShopCode,
      shopName: this.shopName,
      status: "counting",
      productSelection: "selected",
      createdAt: Date.now(),
      products: [],
    };
    const updatedSessions = [session, ...this.sessions];
    if (!this.saveSessions(updatedSessions)) return;
    this.sessions = updatedSessions;
    this.openSession(session);
    if (this.staffMode) {
      void this.staffCountService
        .saveDraftMeta(session.shopCode, this.staffUid, session.id, {
          staffName: this.userName,
          shopName: session.shopName,
          createdAt: session.createdAt,
          updatedAt: Date.now(),
        })
        .catch(() => undefined);
    }
  }

  openSession(session: CountSession, editCompleted = false): void {
    this.errorMessage = "";
    this.noticeMessage = "";
    this.currentSession = session;
    this.editingCompletedSession = session.status === "completed" && editCompleted;
    this.selectedShopCode = session.shopCode;
    this.products = session.products.map((product) => ({ ...product }));
    this.activeProduct = null;
    this.searchText = "";
    this.countedQuantityInput = "";
    this.currentTab = session.status === "completed" && !editCompleted ? "results" : "count";
  }

  editSession(session: CountSession): void {
    if (this.staffMode && session.status === "completed") {
      // Completed staff sessions are view-only; open the detail instead.
      this.openSession(session);
      return;
    }
    this.openSession(session, true);
  }

  editCurrentSession(): void {
    if (this.currentSession) this.editSession(this.currentSession);
  }

  deleteSession(session: CountSession): void {
    if (this.staffMode && session.status === "completed") {
      this.noticeMessage = "Phiên đã hoàn thành chỉ được xem lại chi tiết, không xóa được.";
      return;
    }
    const confirmation = session.status === "completed"
      ? `Xóa phiên kiểm kê ${session.shopCode} ngày ${new Intl.DateTimeFormat("vi-VN").format(new Date(session.createdAt))}? Kết quả của phiên sẽ bị xóa khỏi thiết bị này.`
      : `Xóa phiên kiểm kê ${session.shopCode} đang thực hiện? Các số đếm của phiên sẽ bị xóa khỏi thiết bị này.`;
    if (!window.confirm(confirmation)) return;

    const updatedSessions = this.sessions.filter((item) => item.id !== session.id);
    if (!this.saveSessions(updatedSessions)) return;
    this.sessions = updatedSessions;
    if (this.staffMode && session.status === "counting") {
      void this.staffCountService.deleteDraft(session.shopCode, this.staffUid, session.id).catch(() => undefined);
    }
    if (this.currentSession?.id === session.id) {
      this.currentSession = null;
      this.editingCompletedSession = false;
      this.activeProduct = null;
    }
    this.noticeMessage = "Đã xóa phiên kiểm kê khỏi thiết bị này.";
  }

  backToSessions(): void {
    this.currentSession = null;
    this.editingCompletedSession = false;
    this.activeProduct = null;
    this.loadSavedSessions();
  }

  selectProduct(product: CountProduct): void {
    const session = this.currentSession;
    if (!session || !this.canEditSession) return;

    let sessionProduct = this.products.find((item) => item.code === product.code);
    const addedToSession = !sessionProduct;
    if (!sessionProduct) {
      sessionProduct = { ...product, countedQuantity: null };
      this.products = [...this.products, sessionProduct];
      session.products = this.products.map((item) => ({ ...item }));
      if (!this.saveSessions()) {
        this.products = this.products.filter((item) => item.code !== product.code);
        session.products = this.products.map((item) => ({ ...item }));
        return;
      }
    }

    if (!sessionProduct.unit && product.unit) sessionProduct.unit = product.unit;
    this.activeProduct = sessionProduct;
    this.searchText = "";
    this.countedQuantityInput =
      sessionProduct.countedQuantity === null ? "" : String(sessionProduct.countedQuantity);
    this.errorMessage = "";
    this.noticeMessage = addedToSession ? `${product.code} đã được thêm vào phiên kiểm kê.` : "";
    setTimeout(() => this.quantityInput?.nativeElement.focus(), 0);
  }

  /**
   * Resolves the typed query to one product: an exact code match, an exact
   * digit-part match (leading zeros aside), or the single fuzzy match.
   * Shared by the Enter key and the numeric code pad's confirm button.
   */
  private resolveSearchTarget(): CountProduct | null {
    const query = normalizeFilterText(this.searchText);
    const exactMatch = this.catalogProducts.find((product) => normalizeFilterText(product.code) === query);
    // Typing the code's full number part (leading zeros aside) is an exact
    // match too, so Enter opens that product even when fragments of other
    // codes also match the typed digits.
    const queryDigits = query.replace(/\D/g, "").replace(/^0+/, "");
    const digitExactMatch = queryDigits
      ? this.catalogProducts.find(
          (product) => product.code.replace(/\D/g, "").replace(/^0+/, "") === queryDigits,
        )
      : undefined;
    return exactMatch || digitExactMatch || (this.matchingProducts.length === 1 ? this.matchingProducts[0] : null);
  }

  selectSearchResult(): void {
    const product = this.resolveSearchTarget();
    if (product) {
      this.errorMessage = "";
      this.noticeMessage = "";
      this.selectProduct(product);
    } else if (this.matchingProducts.length === 0) {
      this.noticeMessage = "";
      this.errorMessage = this.staffMode
        ? "Không tìm thấy mã hàng trong danh mục sản phẩm."
        : "Không tìm thấy mã hàng trong danh mục tồn kho đã lưu.";
    } else {
      this.errorMessage = "";
      this.noticeMessage = "Có nhiều sản phẩm phù hợp. Chọn đúng sản phẩm trong danh sách.";
    }
  }

  /**
   * Status banners must not linger: the moment the user starts another
   * action on this page (any mousedown inside it), whatever error/notice
   * is still showing from before is dismissed. Clearing on mousedown -
   * before the action's own click handler runs - means a message the new
   * action itself produces is set afterwards and stays.
   */
  /** Back online or back to the tab: push whatever the draft queue still holds. */
  @HostListener("window:online")
  onOnlineForDrafts(): void {
    if (!this.staffMode) return;
    void this.flushDraftQueue();
    void this.retryPendingSubmissions();
  }

  @HostListener("document:visibilitychange")
  onVisibilityForDrafts(): void {
    if (!this.staffMode) return;
    if (document.visibilityState === "visible") {
      void this.flushDraftQueue();
      void this.retryPendingSubmissions();
    } else {
      void this.flushDraftQueue();
      void this.syncWipNow();
    }
  }

  @HostListener("window:pagehide")
  onPageHideForDrafts(): void {
    if (!this.staffMode) return;
    void this.flushDraftQueue();
    void this.syncWipNow();
  }

  @HostListener("mousedown")
  onCountingPageMousedown(): void {
    if (!this.errorMessage && !this.noticeMessage) return;
    this.errorMessage = "";
    this.noticeMessage = "";
  }

  /**
   * Physical keyboard for the two counting sheets, so counting also works
   * with a real keyboard on a PC: digits (and "." on the quantity sheet) go
   * to the same handlers as the on-screen pads, Backspace deletes one
   * character, Delete clears, Enter confirms and Escape closes. While the
   * focus sits in a real field the native typing wins and this stays out of
   * the way; while a pad button holds the focus, Enter keeps its native
   * meaning (it presses that button).
   */
  @HostListener("document:keydown", ["$event"])
  onCountingSheetKeydown(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (!this.codePadOpen && !this.activeProduct) {
      return;
    }
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (target?.isContentEditable ?? false)) {
      return;
    }
    const onButton = tag === "BUTTON";
    const key = event.key;
    if (this.codePadOpen) {
      if (/^\d$/.test(key)) {
        event.preventDefault();
        this.searchKeypadPress(key);
      } else if (key === "Backspace") {
        event.preventDefault();
        this.searchKeypadPress("back");
      } else if (key === "Delete") {
        event.preventDefault();
        this.searchKeypadPress("clear");
      } else if (key === "Enter" && !onButton) {
        event.preventDefault();
        this.searchKeypadPress("enter");
      } else if (key === "Escape") {
        event.preventDefault();
        this.closeCodePad();
      }
      return;
    }
    // Quantity sheet of the staff app (the manager form has real inputs and
    // is left to native typing).
    if (!this.staffMode || !this.activeProduct) {
      return;
    }
    if (/^\d$/.test(key)) {
      event.preventDefault();
      this.keypadPress(key);
    } else if (key === "." || key === ",") {
      event.preventDefault();
      this.keypadPress(".");
    } else if (key === "Backspace") {
      event.preventDefault();
      this.keypadPress("back");
    } else if (key === "Delete") {
      event.preventDefault();
      this.keypadPress("clear");
    } else if (key === "Enter" && !onButton) {
      event.preventDefault();
      this.saveCount();
    } else if (key === "Escape") {
      event.preventDefault();
      this.closeCountForm();
    }
  }

  saveCount(): void {
    const product = this.activeProduct;
    const session = this.currentSession;
    const value = Number(this.countedQuantityInput);
    if (!product || !session || this.saving) return;
    if (!Number.isFinite(value) || value < 0) {
      this.errorMessage = "Nhập số lượng thực tế từ 0 trở lên.";
      return;
    }

    this.saving = true;
    this.errorMessage = "";
    const previousQuantity = product.countedQuantity;
    product.countedQuantity = value;
    session.products = this.products.map((item) => ({ ...item }));
    if (!this.saveSessions()) {
      product.countedQuantity = previousQuantity;
      session.products = this.products.map((item) => ({ ...item }));
      this.saving = false;
      return;
    }
    if (this.staffMode) {
      this.lastCounted = { code: product.code, qty: value, updated: previousQuantity !== null };
      this.queueDraftPut(session, product);
      this.clearWipSync();
    }
    this.activeProduct = null;
    this.countedQuantityInput = "";
    this.searchText = "";
    this.saving = false;
    this.noticeMessage = `Đã lưu số đếm ${product.name}. Kết quả đối chiếu sẽ hiện sau khi hoàn thành phiên.`;
    if (this.staffMode) {
      // Counting flow: the pad reopens at once so the next code can be keyed in.
      this.codePadError = "";
      this.codePadOpen = true;
      this.scrollStaffViewToTop();
    } else {
      this.searchInput?.nativeElement.focus();
    }
  }

  /** Opens the numeric code pad (the staff search bar is only a tap target now). */
  openCodePad(): void {
    this.codePadError = "";
    this.codePadOpen = true;
    this.scrollStaffViewToTop();
  }

  /**
   * Counting flow: after each saved product (and whenever the code pad
   * opens) the staff view returns to the very top - the page behind the
   * sheet and the sheet's own scroll position - so the next code always
   * starts from the top instead of wherever the list happened to be
   * scrolled to, which left the sheet's head out of reach.
   */
  private scrollStaffViewToTop(): void {
    window.scrollTo(0, 0);
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      document.querySelector(".staff-code-sheet")?.scrollTo(0, 0);
    });
  }

  closeCodePad(): void {
    this.codePadOpen = false;
  }

  /** Code pad match row: jump straight into the quantity sheet for that product. */
  pickFromPad(product: CountProduct): void {
    this.codePadOpen = false;
    this.selectProduct(product);
  }

  /** Code pad confirm: opens the resolved product, or explains why it cannot. */
  confirmCodePad(): void {
    const product = this.resolveSearchTarget();
    if (product) {
      this.codePadOpen = false;
      this.selectProduct(product);
      return;
    }
    this.codePadError = this.matchingProducts.length
      ? `Có ${this.matchingProducts.length} sản phẩm khớp — chạm vào đúng sản phẩm trong danh sách phía trên.`
      : "Không tìm thấy mã khớp — kiểm tra lại phần số đã bấm.";
  }

  /**
   * Digit pad of the code-entry sheet: builds the code query with big touch
   * keys - staff never type letters, matchingProducts resolves the typed
   * digits against the full codes (fragments included).
   */
  searchKeypadPress(key: string): void {
    this.codePadError = "";
    if (key === "clear") {
      this.searchText = "";
      return;
    }
    if (key === "back") {
      this.searchText = this.searchText.slice(0, -1);
      return;
    }
    if (key === "enter") {
      this.confirmCodePad();
      return;
    }
    if (/^\d$/.test(key)) {
      this.searchText += key;
    }
  }

  /** Staff app sheet: removes the active product from the session entirely. */
  removeActiveProduct(): void {
    const product = this.activeProduct;
    if (!product) return;
    if (product.countedQuantity !== null) {
      this.deleteCountedProduct(product);
    } else {
      this.removePendingProduct(product);
    }
    this.closeCountForm();
  }

  /** Stepper chips of the staff app sheet: quick +/- amounts on the quantity. */
  /** POS-style keypad of the staff app sheet: edits the quantity input as text. */
  keypadPress(key: string): void {
    const current = this.countedQuantityInput || "";
    if (key === "clear") {
      this.countedQuantityInput = "";
    } else if (key === "back") {
      this.countedQuantityInput = current.slice(0, -1);
    } else if (key === ".") {
      if (!current.includes(".")) this.countedQuantityInput = `${current || "0"}.`;
    } else if (/^\d$/.test(key)) {
      this.countedQuantityInput = current === "0" ? key : current + key;
    }
    this.scheduleWipSync();
  }

  adjustQuantity(delta: number): void {
    const current = Number(this.countedQuantityInput);
    const base = Number.isFinite(current) ? current : 0;
    const next = Math.max(0, Math.round((base + delta) * 1000) / 1000);
    this.countedQuantityInput = String(next);
    this.scheduleWipSync();
  }

  closeCountForm(): void {
    this.clearWipSync();
    this.activeProduct = null;
    this.countedQuantityInput = "";
    this.errorMessage = "";
    this.searchInput?.nativeElement.focus();
  }

  removePendingProduct(product: CountProduct): void {
    if (product.countedQuantity !== null) return;
    this.removeProductFromSession(product);
  }

  deleteCountedProduct(product: CountProduct): void {
    if (product.countedQuantity === null) return;
    if (!window.confirm(`Xóa ${product.code} khỏi kết quả kiểm kê?`)) return;
    this.removeProductFromSession(product);
  }

  private removeProductFromSession(product: CountProduct): void {
    const session = this.currentSession;
    if (!session) return;
    const originalProducts = this.products;
    this.products = this.products.filter((item) => item.code !== product.code);
    session.products = this.products.map((item) => ({ ...item }));
    if (!this.saveSessions()) {
      this.products = originalProducts;
      session.products = this.products.map((item) => ({ ...item }));
      return;
    }
    this.queueDraftDelete(session, product.code);
    if (this.activeProduct?.code === product.code) {
      this.activeProduct = null;
      this.countedQuantityInput = "";
    }
  }

  difference(product: CountProduct): number {
    return product.countedQuantity === null ? 0 : product.countedQuantity - product.expectedQuantity;
  }

  differenceAmount(product: CountProduct): number {
    return this.difference(product) * product.unitPrice;
  }

  completeSession(): void {
    const session = this.currentSession;
    if (!session || this.saving) return;
    if (this.activeProduct) {
      this.errorMessage = "Hãy kiểm kê hoặc đóng sản phẩm đang nhập trước khi hoàn thành.";
      return;
    }
    if (this.countedProducts.length === 0) {
      this.errorMessage = "Hãy kiểm kê ít nhất một sản phẩm trước khi hoàn thành.";
      return;
    }
    if (this.products.some((product) => product.countedQuantity === null)) {
      this.errorMessage = "Còn mã đã thêm nhưng chưa đếm. Hãy đếm hoặc xóa các mã đó trước khi hoàn thành.";
      return;
    }

    const completedSession: CountSession = {
      ...session,
      status: "completed",
      completedAt: Date.now(),
      products: this.products.map((product) => ({ ...product })),
    };
    const updatedSessions = this.sessions.map((item) =>
      item.id === completedSession.id ? completedSession : item,
    );
    if (!this.saveSessions(updatedSessions)) return;
    this.sessions = updatedSessions;
    this.currentSession = completedSession;
    this.editingCompletedSession = false;
    this.activeProduct = null;
    this.currentTab = "results";
    this.errorMessage = "";
    this.noticeMessage = "Đã hoàn thành kiểm kê. Có thể xuất báo cáo Excel.";
    if (this.staffMode) {
      this.submitResult = {
        sessionId: completedSession.id,
        state: "sending",
        shopName: completedSession.shopName,
        codes: completedSession.products.filter((product) => product.countedQuantity !== null).length,
        totalQty: completedSession.products.reduce((sum, product) => sum + (product.countedQuantity || 0), 0),
        at: Date.now(),
      };
      void this.submitSessionToServer(completedSession).then((submitted) => {
        if (this.submitResult?.sessionId === completedSession.id) {
          this.submitResult = { ...this.submitResult, state: submitted ? "sent" : "pending", at: Date.now() };
        }
        if (submitted) {
          void this.staffCountService
            .deleteDraft(completedSession.shopCode, this.staffUid, completedSession.id)
            .catch(() => undefined);
        }
      });
    }
  }

  /** Builds the server payload for one finished staff count sheet. */
  private buildSubmission(session: CountSession): CountSubmission {
    return {
      id: session.id,
      staffUid: this.staffUid,
      staffName: this.userName,
      shopCode: session.shopCode,
      shopName: session.shopName,
      createdAt: session.createdAt,
      completedAt: session.completedAt || Date.now(),
      ...(session.capturedStock && session.stockCapturedAt
        ? { stockCapturedAt: session.stockCapturedAt }
        : {}),
      items: session.products
        .filter((product) => product.countedQuantity !== null)
        .map((product) => {
          const captured = session.capturedStock?.[product.code];
          return {
            code: product.code,
            name: product.name,
            unit: product.unit,
            countedQuantity: product.countedQuantity as number,
            ...(product.outsideCatalog ? { outsideCatalog: true } : {}),
            ...(captured
              ? { expectedQuantity: captured.q, unitPrice: captured.p }
              : {}),
          };
        }),
    };
  }

  /**
   * Staff mode: pushes a finished sheet to the manager. The sheet counts are
   * blind — staff can write their own sheet but can never read anyone's.
   * Failures (e.g. no signal in the warehouse) keep the sheet on the device
   * flagged as pending and it is retried on the next visit.
   */
  private async submitSessionToServer(session: CountSession): Promise<boolean> {
    try {
      // Freeze the system stock of the counted codes right at completion:
      // the manager later compares against THIS, however stock moves after.
      // Captured once and persisted on the session, so a pending-submit
      // retry sends the same frozen numbers. A failed capture (offline)
      // never blocks the submission — the review falls back to the day
      // snapshot / live stock for such sheets.
      if (!session.capturedStock) {
        const codes = session.products
          .filter((product) => product.countedQuantity !== null)
          .map((product) => product.code);
        const captured = await this.staffCountService.captureStockForCodes(session.shopCode, codes);
        if (captured) {
          session.capturedStock = captured;
          session.stockCapturedAt = Date.now();
          this.sessions = this.sessions.map((item) => (item.id === session.id ? session : item));
          this.saveSessions();
        }
      }
      await this.staffCountService.submitCount(this.buildSubmission(session));
      session.submittedAt = Date.now();
      session.submitPending = false;
      this.sessions = this.sessions.map((item) => (item.id === session.id ? session : item));
      this.saveSessions();
      if (this.currentSession?.id === session.id) {
        this.noticeMessage = "Đã hoàn thành và nộp kết quả kiểm kê cho quản lý.";
      }
      return true;
    } catch (error) {
      console.warn("Chưa nộp được kết quả kiểm kê, sẽ thử lại sau:", error);
      session.submitPending = true;
      this.sessions = this.sessions.map((item) => (item.id === session.id ? session : item));
      this.saveSessions();
      if (this.currentSession?.id === session.id) {
        this.noticeMessage =
          "Đã hoàn thành kiểm kê trên thiết bị này. Chưa nộp được kết quả (mất mạng?) — hệ thống sẽ tự nộp lại khi có mạng.";
      }
      return false;
    }
  }

  private async retryPendingSubmissions(): Promise<void> {
    const pending = this.sessions.filter(
      (session) => session.status === "completed" && session.submitPending,
    );
    for (const session of pending) {
      const submitted = await this.submitSessionToServer(session);
      if (!submitted) continue;
      void this.staffCountService.deleteDraft(session.shopCode, this.staffUid, session.id).catch(() => undefined);
      if (this.submitResult?.sessionId === session.id && this.submitResult.state === "pending") {
        this.submitResult = { ...this.submitResult, state: "sent", at: Date.now() };
      }
    }
  }

  // ---- Server-draft mirror (staff mode) --------------------------------
  // The local session stays the working copy; every saved count is ALSO
  // written to count_drafts on the server, one product at a time. If the
  // browser throws the page away (Safari tab discard, app switch, restart),
  // the next visit rebuilds the session from the server copy.

  private draftOpKey(sessionId: string, code: string): string {
    return `${sessionId}|${code}`;
  }

  /** Draft writes still waiting for the server, for the CURRENT session. */
  get draftPendingCount(): number {
    const session = this.currentSession;
    if (!session) return 0;
    let count = 0;
    for (const op of this.draftQueue.values()) {
      if (op.sessionId === session.id) count++;
    }
    return count;
  }

  /** Whether the most recently saved count has reached the server draft. */
  get lastCountedSynced(): boolean {
    const session = this.currentSession;
    if (!session || !this.lastCounted) return true;
    return !this.draftQueue.has(this.draftOpKey(session.id, this.lastCounted.code));
  }

  private queueDraftPut(session: CountSession, product: CountProduct): void {
    if (!this.staffMode || session.status !== "counting" || product.countedQuantity === null) return;
    this.draftQueue.set(this.draftOpKey(session.id, product.code), {
      sessionId: session.id,
      shopCode: session.shopCode,
      type: "put",
      item: {
        code: product.code,
        name: product.name,
        unit: product.unit,
        countedQuantity: product.countedQuantity,
        ...(product.outsideCatalog ? { outsideCatalog: true } : {}),
      },
    });
    void this.flushDraftQueue();
  }

  private queueDraftDelete(session: CountSession, code: string): void {
    if (!this.staffMode || session.status !== "counting") return;
    this.draftQueue.set(this.draftOpKey(session.id, code), {
      sessionId: session.id,
      shopCode: session.shopCode,
      type: "delete",
    });
    void this.flushDraftQueue();
  }

  private async flushDraftQueue(): Promise<void> {
    if (this.draftFlushing || !this.staffMode) return;
    this.draftFlushing = true;
    const touchedSessions = new Set<string>();
    try {
      while (this.draftQueue.size > 0) {
        const entry = this.draftQueue.entries().next().value as
          | [string, { sessionId: string; shopCode: string; type: "put" | "delete"; item?: CountDraftItem }]
          | undefined;
        if (!entry) break;
        const [key, op] = entry;
        try {
          if (op.type === "put" && op.item) {
            await this.staffCountService.saveDraftItem(op.shopCode, this.staffUid, op.sessionId, op.item);
          } else {
            await this.staffCountService.deleteDraftItem(
              op.shopCode,
              this.staffUid,
              op.sessionId,
              key.slice(op.sessionId.length + 1),
            );
          }
        } catch {
          break; // Offline or node not open yet: keep the queue for the next retry.
        }
        if (this.draftQueue.get(key) === op) this.draftQueue.delete(key);
        touchedSessions.add(op.sessionId);
      }
      // One header refresh per drained session keeps its freshness current.
      for (const sessionId of touchedSessions) {
        const session = this.sessions.find((item) => item.id === sessionId);
        if (!session || this.draftQueue.size > 0) continue;
        await this.staffCountService
          .saveDraftMeta(session.shopCode, this.staffUid, session.id, {
            staffName: this.userName,
            shopName: session.shopName,
            createdAt: session.createdAt,
            updatedAt: Date.now(),
          })
          .catch(() => undefined);
      }
    } finally {
      this.draftFlushing = false;
    }
  }

  /** Debounced mirror of the open quantity sheet (code + digits typed so far). */
  scheduleWipSync(): void {
    if (!this.staffMode) return;
    if (this.wipSyncTimer) clearTimeout(this.wipSyncTimer);
    this.wipSyncTimer = setTimeout(() => {
      void this.syncWipNow();
    }, 500);
  }

  private async syncWipNow(): Promise<void> {
    const session = this.currentSession;
    if (!this.staffMode || !session || session.status !== "counting") return;
    const wip = this.activeProduct ? { code: this.activeProduct.code, input: this.countedQuantityInput } : null;
    await this.staffCountService
      .saveDraftWip(session.shopCode, this.staffUid, session.id, wip)
      .catch(() => undefined);
  }

  /** The sheet was saved or closed: the mid-typing state no longer exists. */
  private clearWipSync(): void {
    if (this.wipSyncTimer) {
      clearTimeout(this.wipSyncTimer);
      this.wipSyncTimer = null;
    }
    const session = this.currentSession;
    if (!this.staffMode || !session || session.status !== "counting") return;
    void this.staffCountService
      .saveDraftWip(session.shopCode, this.staffUid, session.id, null)
      .catch(() => undefined);
  }

  /**
   * Rebuilds counting sessions from their server drafts after the local
   * copies were lost (Safari discarded the tab, browser restarted, another
   * device). Drafts older than a day are dropped instead of restored.
   */
  private async restoreServerDrafts(): Promise<void> {
    if (!this.staffMode) return;
    for (const shop of this.shops) {
      let drafts: CountDraft[] = [];
      try {
        drafts = await this.staffCountService.getDrafts(shop.ShopCode, this.staffUid);
      } catch {
        continue;
      }
      for (const draft of drafts) {
        const fresh = draft.updatedAt > 0 && Date.now() - draft.updatedAt <= 24 * 3600 * 1000;
        const local = this.sessions.find((item) => item.id === draft.id);
        if (!fresh || local?.status === "completed") {
          void this.staffCountService.deleteDraft(shop.ShopCode, this.staffUid, draft.id).catch(() => undefined);
          continue;
        }
        if (local) {
          this.reconcileDraft(local, draft);
          continue;
        }
        const session: CountSession = {
          id: draft.id,
          shopCode: shop.ShopCode,
          shopName: draft.shopName || shop.ShopName,
          status: "counting",
          productSelection: "selected",
          createdAt: draft.createdAt || Date.now(),
          products: draft.items.map((item) => ({
            code: item.code,
            name: item.name,
            unit: item.unit,
            expectedQuantity: 0,
            unitPrice: 0,
            countedQuantity: item.countedQuantity,
            ...(item.outsideCatalog ? { outsideCatalog: true } : {}),
          })),
        };
        this.sessions = [session, ...this.sessions];
        this.openSession(session);
        this.saveSessions();
        if (draft.wip) this.restoreWip(draft.wip);
        this.noticeMessage =
          `Đã khôi phục phiếu đang đếm dở từ máy chủ (${draft.items.length} mã đã đếm). ` +
          "Bạn cứ tiếp tục đếm — không phải nhập lại.";
      }
    }
  }

  /** Aligns a surviving local session with its server draft (local copy wins). */
  private reconcileDraft(session: CountSession, draft: CountDraft): void {
    const serverItems = new Map(draft.items.map((item) => [item.code, item]));
    for (const product of session.products) {
      if (product.countedQuantity === null) continue;
      const serverItem = serverItems.get(product.code);
      if (!serverItem || serverItem.countedQuantity !== product.countedQuantity) {
        this.queueDraftPut(session, product);
      }
      serverItems.delete(product.code);
    }
    for (const code of serverItems.keys()) {
      this.queueDraftDelete(session, code);
    }
  }

  /** Reopens the quantity sheet exactly where a discarded page left it. */
  private restoreWip(wip: { code: string; input: string }): void {
    const product =
      this.products.find((item) => item.code === wip.code) ||
      this.catalogProducts.find((item) => item.code === wip.code);
    if (!product) return;
    this.selectProduct(product);
    this.countedQuantityInput = wip.input;
  }

  closeSubmitResult(toSessionList: boolean): void {
    this.submitResult = null;
    if (toSessionList) this.backToSessions();
  }

  async exportReport(): Promise<void> {
    if (!this.currentSession || this.countedProducts.length === 0 || this.exporting) return;
    this.exporting = true;
    this.errorMessage = "";
    try {
      const rows = this.countedProducts.map((product) => ({
        "Mã SP": product.code,
        "SL đếm": product.countedQuantity,
        "Tên SP": product.name,
        "SL tồn kho": product.expectedQuantity,
        "SL chênh lệch": this.difference(product),
        "Đơn giá": product.unitPrice,
        "Thành tiền": this.differenceAmount(product),
      }));
      const date = new Date(this.currentSession.createdAt).toISOString().slice(0, 10);
      await this.excelExportService.exportJsonToExcel(
        rows,
        `Kiem-ke-${this.currentSession.shopCode}-${date}.xlsx`,
        "Kết quả kiểm kê",
      );
    } catch (error) {
      this.errorMessage = `Không xuất được báo cáo Excel: ${this.errorText(error)}`;
    } finally {
      this.exporting = false;
    }
  }

  /** Local yyyy-MM-dd for the date input (avoids UTC shift of toISOString). */
  private static todayInputValue(): string {
    const now = new Date();
    const month = `${now.getMonth() + 1}`.padStart(2, "0");
    const day = `${now.getDate()}`.padStart(2, "0");
    return `${now.getFullYear()}-${month}-${day}`;
  }

  /** Deterministic id of the saved final review for the selected day or date range. */
  private reviewIdForSelectedDay(): string {
    if (this.isDateRange && this.reviewDate !== this.reviewEndDate) {
      return `review-${this.reviewDate.replaceAll("-", "")}-${this.reviewEndDate.replaceAll("-", "")}`;
    }
    return `review-${this.reviewDate.replaceAll("-", "")}`;
  }

  formatDisplayDate(dateStr: string): string {
    if (!dateStr) return "";
    const parts = dateStr.split("-");
    if (parts.length !== 3) return dateStr;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  get displayDateText(): string {
    if (this.isDateRange && this.reviewDate !== this.reviewEndDate) {
      return `${this.formatDisplayDate(this.reviewDate)} - ${this.formatDisplayDate(this.reviewEndDate)}`;
    }
    return this.formatDisplayDate(this.reviewDate);
  }

  toggleCalendarPopup(trigger?: HTMLElement): void {
    this.showCalendarPopup = !this.showCalendarPopup;
    if (this.showCalendarPopup) {
      if (trigger) {
        const rect = trigger.getBoundingClientRect();
        const popupHeight = 420;
        const spaceBelow = window.innerHeight - rect.bottom;
        const spaceAbove = rect.top;
        this.openAbove = spaceBelow < popupHeight && spaceAbove > spaceBelow;
      }
      if (this.reviewDate) {
        const [y, m] = this.reviewDate.split("-").map(Number);
        if (y && m) {
          this.calendarYear = y;
          this.calendarMonth = m;
        }
      }
      this.generateCalendarCells();
      if (!this.allShopSubmissions.length) {
        this.loadShopSubmissionsForCalendar();
      }
    }
  }

  setCalendarMode(mode: "single" | "range"): void {
    this.calendarMode = mode;
    this.rangeClickStep = 0;
    if (mode === "single") {
      this.reviewEndDate = this.reviewDate;
      this.isDateRange = false;
    } else {
      this.isDateRange = true;
    }
    this.generateCalendarCells();
  }

  prevCalendarMonth(): void {
    if (this.calendarMonth === 1) {
      this.calendarMonth = 12;
      this.calendarYear--;
    } else {
      this.calendarMonth--;
    }
    this.generateCalendarCells();
  }

  nextCalendarMonth(): void {
    if (this.calendarMonth === 12) {
      this.calendarMonth = 1;
      this.calendarYear++;
    } else {
      this.calendarMonth++;
    }
    this.generateCalendarCells();
  }

  goToTodayCalendar(): void {
    const now = new Date();
    this.calendarYear = now.getFullYear();
    this.calendarMonth = now.getMonth() + 1;
    this.generateCalendarCells();
  }

  onCalendarDayClick(cell: CalendarCell): void {
    if (this.calendarMode === "single") {
      this.reviewDate = cell.dateStr;
      this.reviewEndDate = cell.dateStr;
      this.isDateRange = false;
      this.showCalendarPopup = false;
      this.loadSubmissions();
    } else {
      if (this.rangeClickStep === 0) {
        this.reviewDate = cell.dateStr;
        this.reviewEndDate = cell.dateStr;
        this.rangeClickStep = 1;
        this.generateCalendarCells();
      } else {
        let start = this.reviewDate;
        let end = cell.dateStr;
        if (start > end) {
          [start, end] = [end, start];
        }
        this.reviewDate = start;
        this.reviewEndDate = end;
        this.isDateRange = true;
        this.rangeClickStep = 0;
        this.showCalendarPopup = false;
        this.loadSubmissions();
      }
    }
  }

  applyDateRange(): void {
    if (this.reviewDate > this.reviewEndDate) {
      const temp = this.reviewDate;
      this.reviewDate = this.reviewEndDate;
      this.reviewEndDate = temp;
    }
    this.isDateRange = this.reviewDate !== this.reviewEndDate;
    this.showCalendarPopup = false;
    this.loadSubmissions();
  }

  quickSelectDate(dateStr: string): void {
    this.reviewDate = dateStr;
    this.reviewEndDate = dateStr;
    this.isDateRange = false;
    this.loadSubmissions();
  }

  quickDateTooltip(dateStr: string): string {
    const list = this.submissionsByDate[dateStr] || [];
    if (!list.length) return `Ngày ${this.formatDisplayDate(dateStr)}: Chưa có phiếu`;
    const lines = list.map((s) => {
      const time = new Date(s.completedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
      return `• ${s.staffName} (${time} - ${s.items.length} mã)`;
    });
    return `Phiếu kiểm kê ngày ${this.formatDisplayDate(dateStr)} (${list.length} phiếu):\n${lines.join("\n")}`;
  }

  async loadShopSubmissionsForCalendar(): Promise<void> {
    if (this.staffMode || !this.selectedShopCode) return;
    try {
      this.calendarLoading = true;
      const all = await this.staffCountService.listSubmissions(this.selectedShopCode);
      this.allShopSubmissions = all;
      this.indexSubmissionsByDate();
      this.generateCalendarCells();
    } catch {
      this.allShopSubmissions = [];
      this.submissionsByDate = {};
      this.generateCalendarCells();
    } finally {
      this.calendarLoading = false;
    }
  }

  private indexSubmissionsByDate(): void {
    const map: Record<string, CountSubmission[]> = {};
    for (const sub of this.allShopSubmissions) {
      if (!sub.completedAt) continue;
      const d = new Date(sub.completedAt);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      const key = `${y}-${m}-${day}`;
      if (!map[key]) map[key] = [];
      map[key].push(sub);
    }
    this.submissionsByDate = map;
    this.recentCountDates = Object.keys(map)
      .sort((a, b) => b.localeCompare(a))
      .slice(0, 3);
  }

  generateCalendarCells(): void {
    const year = this.calendarYear;
    const month = this.calendarMonth;
    const firstDay = new Date(year, month - 1, 1);
    const startWeekday = (firstDay.getDay() + 6) % 7; // 0 for Mon, 6 for Sun
    const daysInMonth = new Date(year, month, 0).getDate();
    const daysInPrevMonth = new Date(year, month - 1, 0).getDate();
    const todayStr = InventoryCountComponent.todayInputValue();

    const cells: CalendarCell[] = [];

    // Previous month trailing days
    for (let i = startWeekday - 1; i >= 0; i--) {
      const dayNum = daysInPrevMonth - i;
      const prevDate = new Date(year, month - 2, dayNum);
      const dateStr = this.toDateInputValue(prevDate);
      const subs = this.submissionsByDate[dateStr] || [];
      cells.push({
        dayNumber: dayNum,
        dateStr,
        isCurrentMonth: false,
        isToday: dateStr === todayStr,
        isSelected: this.isDateSelected(dateStr),
        isInRange: this.isDateInRange(dateStr),
        isRangeStart: dateStr === this.reviewDate,
        isRangeEnd: dateStr === this.reviewEndDate,
        hasSubmissions: subs.length > 0,
        submissions: subs,
      });
    }

    // Current month days
    for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
      const curDate = new Date(year, month - 1, dayNum);
      const dateStr = this.toDateInputValue(curDate);
      const subs = this.submissionsByDate[dateStr] || [];
      cells.push({
        dayNumber: dayNum,
        dateStr,
        isCurrentMonth: true,
        isToday: dateStr === todayStr,
        isSelected: this.isDateSelected(dateStr),
        isInRange: this.isDateInRange(dateStr),
        isRangeStart: dateStr === this.reviewDate,
        isRangeEnd: dateStr === this.reviewEndDate,
        hasSubmissions: subs.length > 0,
        submissions: subs,
      });
    }

    // Next month padding days to complete grid
    const remaining = (7 - (cells.length % 7)) % 7;
    const totalNeeded = cells.length + remaining < 35 ? 35 - cells.length : remaining;
    for (let dayNum = 1; dayNum <= totalNeeded; dayNum++) {
      const nextDate = new Date(year, month, dayNum);
      const dateStr = this.toDateInputValue(nextDate);
      const subs = this.submissionsByDate[dateStr] || [];
      cells.push({
        dayNumber: dayNum,
        dateStr,
        isCurrentMonth: false,
        isToday: dateStr === todayStr,
        isSelected: this.isDateSelected(dateStr),
        isInRange: this.isDateInRange(dateStr),
        isRangeStart: dateStr === this.reviewDate,
        isRangeEnd: dateStr === this.reviewEndDate,
        hasSubmissions: subs.length > 0,
        submissions: subs,
      });
    }

    this.calendarCells = cells;
  }

  private toDateInputValue(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  isDateSelected(dateStr: string): boolean {
    if (this.isDateRange && this.reviewDate !== this.reviewEndDate) {
      return dateStr === this.reviewDate || dateStr === this.reviewEndDate;
    }
    return dateStr === this.reviewDate;
  }

  isDateInRange(dateStr: string): boolean {
    if (!this.isDateRange || this.reviewDate === this.reviewEndDate) return false;
    let start = this.reviewDate;
    let end = this.reviewEndDate;
    if (start > end) [start, end] = [end, start];
    return dateStr >= start && dateStr <= end;
  }

  /**
   * Manager review, organised by day/range and shop: loads the sheets staff
   * submitted for the selected shop, keeps only the selected day or date range, and shows
   * ONE staff member's sheet at a time — sheets are never merged together.
   * The confirmed final quantity is still one number per product per day;
   * other staff counts of the same product appear only as a reference chip,
   * never summed and never auto-picked.
   */
  async loadSubmissions(): Promise<void> {
    if (this.staffMode || this.submissionsLoading) return;
    this.submissionsLoading = true;
    this.submissionsError = "";
    this.reviewNotice = "";
    try {
      const all = await this.staffCountService.listSubmissions(this.selectedShopCode);
      this.submissions = all;
      this.allShopSubmissions = all;
      this.indexSubmissionsByDate();
      this.generateCalendarCells();

      const isRange = this.isDateRange && this.reviewDate !== this.reviewEndDate;
      if (!isRange) {
        const [year, month, day] = this.reviewDate.split("-").map(Number);
        this.daySubmissions = all
          .filter((submission) => {
            const at = new Date(submission.completedAt);
            return at.getFullYear() === year && at.getMonth() + 1 === month && at.getDate() === day;
          })
          .sort((first, second) => first.completedAt - second.completedAt);
      } else {
        let startStr = this.reviewDate;
        let endStr = this.reviewEndDate;
        if (startStr > endStr) {
          [startStr, endStr] = [endStr, startStr];
          this.reviewDate = startStr;
          this.reviewEndDate = endStr;
        }
        const [sYear, sMonth, sDay] = startStr.split("-").map(Number);
        const [eYear, eMonth, eDay] = endStr.split("-").map(Number);
        const startTime = new Date(sYear, sMonth - 1, sDay, 0, 0, 0, 0).getTime();
        const endTime = new Date(eYear, eMonth - 1, eDay, 23, 59, 59, 999).getTime();
        this.daySubmissions = all
          .filter((submission) => {
            const at = submission.completedAt;
            return at >= startTime && at <= endTime;
          })
          .sort((first, second) => first.completedAt - second.completedAt);
      }

      this.selectedSubmission = null;
      this.sheetRows = [];
      // Freeze the comparison baseline: each sheet compares against the
      // stock snapshot of its own counting day, the summary against the
      // selected (or last range) day's snapshot.
      await this.ensureStockSnapshots([
        ...this.daySubmissions.map((submission) => this.dateKeyOf(submission.completedAt)),
        this.baselineDateKey(),
      ]);
      await this.prepareFinalQuantities();
      this.reviewLoaded = true;
      this.computeUncountedProducts();
      this.buildDaySummary();
      this.trySelectSheetFromParam();
    } catch (error) {
      this.submissionsError = this.errorText(error);
    } finally {
      this.submissionsLoading = false;
    }
  }

  /** Opens the detail of one staff sheet: its products and money differences. */
  selectSubmission(submission: CountSubmission): void {
    this.applySheetSelection(submission);
    if (this.sheetParamId !== submission.id) {
      this.pushedSheetParam = true;
      void this.router.navigate(["/kiem-ke"], { queryParams: { phieu: submission.id } });
    }
  }

  /** Applies the detail state for one sheet (no navigation). */
  private applySheetSelection(submission: CountSubmission): void {
    this.selectedSubmission = submission;
    this.buildSheetRows();
    this.reviewNotice = "";
  }

  /** Selects the sheet named by the ?phieu= param once its list is loaded. */
  private trySelectSheetFromParam(): void {
    const id = this.sheetParamId;
    if (!id || this.selectedSubmission?.id === id) return;
    const submission = this.daySubmissions.find((item) => item.id === id);
    if (submission) this.applySheetSelection(submission);
  }

  /** Manager-only: permanently deletes one submitted sheet of the day. */
  async deleteReviewSheet(submission: CountSubmission): Promise<void> {
    if (this.staffMode || this.deletingSubmission) return;
    const when = new Intl.DateTimeFormat("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(submission.completedAt));
    if (
      !window.confirm(
        `Xóa phiếu của ${submission.staffName} (nộp lúc ${when}) khỏi dữ liệu đối chiếu của ${this.selectedShopCode}? Hành động này không hoàn tác được.`,
      )
    ) {
      return;
    }
    this.deletingSubmission = true;
    this.errorMessage = "";
    try {
      await this.staffCountService.deleteSubmission(this.selectedShopCode, submission.id);
      if (this.selectedSubmission?.id === submission.id) this.backToSheetList();
      await this.loadSubmissions();
    } catch (error) {
      this.errorMessage = `Không xóa được phiếu: ${this.errorText(error)}`;
    } finally {
      this.deletingSubmission = false;
    }
  }

  /** Back to the sheet list; product rows are only shown inside a detail. */
  backToSheetList(): void {
    if (this.sheetParamId) {
      if (this.pushedSheetParam) {
        // The detail was opened in-app, so its ?phieu= entry is ours to
        // consume: going back one entry drops the param, and the param
        // subscription clears the selection - the same path the browser
        // Back button takes.
        this.location.back();
        return;
      }
      // Deep-linked detail: no in-app entry to consume, just drop the param.
      void this.router.navigate(["/kiem-ke"]);
    }
    this.clearSheetSelection();
  }

  /** Clears the open sheet's detail state (no navigation). */
  private clearSheetSelection(): void {
    this.selectedSubmission = null;
    this.sheetRows = [];
  }

  /** yyyy-MM-dd (local) of a timestamp — the stock-snapshot key of that day. */
  private dateKeyOf(timestamp: number): string {
    return this.toDateInputValue(new Date(timestamp));
  }

  /** The day whose stock the summary and uncounted list compare against. */
  private baselineDateKey(): string {
    if (this.isDateRange && this.reviewDate !== this.reviewEndDate) {
      return this.reviewDate > this.reviewEndDate ? this.reviewDate : this.reviewEndDate;
    }
    return this.reviewDate;
  }

  private snapshotCacheKey(dateKey: string): string {
    return `${this.selectedShopCode}|${dateKey}`;
  }

  /** Fetches (once per shop and day) the frozen snapshots the review needs. */
  private async ensureStockSnapshots(dateKeys: string[]): Promise<void> {
    const missing = Array.from(new Set(dateKeys)).filter(
      (dateKey) => dateKey && !this.stockSnapshots.has(this.snapshotCacheKey(dateKey)),
    );
    await Promise.all(
      missing.map(async (dateKey) => {
        const snapshot = await this.staffCountService
          .getStockSnapshot(this.selectedShopCode, dateKey)
          .catch(() => null);
        this.stockSnapshots.set(this.snapshotCacheKey(dateKey), snapshot);
      }),
    );
  }

  /**
   * Expected-stock lookup for one counting day: the day's frozen snapshot
   * when it exists, otherwise the live catalog. Sheets from before
   * snapshots existed have no frozen stock — their numbers keep drifting
   * with current stock, and the label next to the table says so.
   */
  private expectedMapFor(
    dateKey: string,
  ): Map<string, { name: string; unit: string; expectedQuantity: number; unitPrice: number }> {
    const snapshot = this.stockSnapshots.get(this.snapshotCacheKey(dateKey));
    if (snapshot) {
      return new Map(
        Object.entries(snapshot.items).map(([code, item]) => [
          code,
          {
            name: item.n || code,
            unit: item.u || "",
            expectedQuantity: Number(item.q) || 0,
            unitPrice: Number(item.p) || 0,
          },
        ]),
      );
    }
    return new Map(
      this.catalogProducts.map((product) => [
        product.code,
        {
          name: product.name,
          unit: product.unit,
          expectedQuantity: product.expectedQuantity,
          unitPrice: product.unitPrice,
        },
      ]),
    );
  }

  /** Human label for which stock a review table compares against. */
  private stockLabelFor(dateKey: string): { label: string; missing: boolean } {
    const snapshot = this.stockSnapshots.get(this.snapshotCacheKey(dateKey));
    if (!snapshot) {
      return {
        label: `Chưa có ảnh tồn kho ngày ${this.formatDisplayDate(dateKey)} — đang so với tồn kho hiện tại, số sẽ còn thay đổi khi tồn kho đổi.`,
        missing: true,
      };
    }
    if (snapshot.source === "stamped") {
      const when = new Intl.DateTimeFormat("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }).format(new Date(snapshot.stampedAt || snapshot.savedAt));
      return {
        label: `Ảnh tồn kho chốt lúc ${when} (không phải tồn cuối ngày kiểm kê).`,
        missing: false,
      };
    }
    return { label: `So với tồn kho cuối ngày ${this.formatDisplayDate(dateKey)}.`, missing: false };
  }

  /**
   * Freezes the CURRENT stock as the comparison baseline for a past day
   * that has no end-of-day snapshot (sheets from before snapshots existed).
   * The true stock of that day is gone; this only stops the numbers from
   * drifting further, and the label keeps saying when it was stamped.
   */
  async stampStockSnapshot(dateKey: string): Promise<void> {
    if (this.staffMode || this.stampingStock || !dateKey) return;
    if (!this.catalogProducts.length) {
      this.submissionsError = "Chưa tải được tồn kho hiện tại để chốt. Thử tải lại trang rồi chốt lại.";
      return;
    }
    const confirmed = window.confirm(
      `Chốt tồn kho HIỆN TẠI làm mốc so sánh cho ngày ${this.formatDisplayDate(dateKey)}?\n\n` +
        "Tồn kho thật của ngày đó không còn khôi phục được. Sau khi chốt, các số đối chiếu của ngày này sẽ đứng yên theo tồn kho lúc chốt.",
    );
    if (!confirmed) return;
    this.stampingStock = true;
    try {
      // Never overwrite a real end-of-day snapshot that a failed fetch
      // hid from us: re-read before writing, and adopt it if it exists.
      const existing = await this.staffCountService
        .getStockSnapshot(this.selectedShopCode, dateKey)
        .catch(() => null);
      if (existing && existing.source !== "stamped") {
        this.stockSnapshots.set(this.snapshotCacheKey(dateKey), existing);
        this.computeUncountedProducts();
        this.buildDaySummary();
        if (this.selectedSubmission) this.buildSheetRows();
        this.reviewNotice = `Ngày ${this.formatDisplayDate(dateKey)} đã có ảnh tồn kho cuối ngày — đã dùng ảnh đó, không chốt đè.`;
        return;
      }
      const items: StockSnapshot["items"] = {};
      for (const product of this.catalogProducts) {
        if (/[.$#[\]\/]/.test(product.code)) continue;
        items[product.code] = {
          q: product.expectedQuantity,
          p: product.unitPrice,
          n: product.name,
          u: product.unit,
        };
      }
      const snapshot: StockSnapshot = {
        shopCode: this.selectedShopCode,
        dateKey,
        savedAt: Date.now(),
        source: "stamped",
        stampedAt: Date.now(),
        items,
      };
      await this.staffCountService.saveStockSnapshot(snapshot);
      this.stockSnapshots.set(this.snapshotCacheKey(dateKey), snapshot);
      this.computeUncountedProducts();
      this.buildDaySummary();
      if (this.selectedSubmission) this.buildSheetRows();
      this.reviewNotice = `Đã chốt tồn kho hiện tại cho ngày ${this.formatDisplayDate(dateKey)} — từ nay số đối chiếu của ngày này đứng yên.`;
    } catch (error) {
      this.submissionsError = this.errorText(error);
    } finally {
      this.stampingStock = false;
    }
  }

  /** Frozen at-completion stock per code across the loaded sheets; the latest sheet counting a code wins. */
  private capturedStockByCode(): Map<string, { expectedQuantity: number; unitPrice: number }> {
    const captured = new Map<string, { expectedQuantity: number; unitPrice: number }>();
    for (const submission of this.daySubmissions) {
      for (const item of submission.items) {
        if (typeof item.expectedQuantity === "number") {
          captured.set(item.code, {
            expectedQuantity: item.expectedQuantity,
            unitPrice: item.unitPrice ?? 0,
          });
        }
      }
    }
    return captured;
  }

  private buildSheetRows(): void {
    const submission = this.selectedSubmission;
    if (!submission) {
      this.sheetRows = [];
      this.sheetStockLabel = "";
      this.sheetStockMissing = false;
      this.sheetDateKey = "";
      return;
    }
    this.sheetDateKey = this.dateKeyOf(submission.completedAt);
    const allCaptured =
      submission.items.length > 0 &&
      submission.items.every((item) => typeof item.expectedQuantity === "number");
    if (allCaptured) {
      const when = new Intl.DateTimeFormat("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }).format(new Date(submission.stockCapturedAt || submission.completedAt));
      this.sheetStockLabel = `SL tồn kho lấy lúc hoàn thành phiếu (${when}) — không thay đổi khi tồn kho đổi.`;
      this.sheetStockMissing = false;
    } else {
      const stock = this.stockLabelFor(this.sheetDateKey);
      this.sheetStockLabel = stock.label;
      this.sheetStockMissing = stock.missing;
    }
    const expectedByCode = this.expectedMapFor(this.sheetDateKey);
    const seenCodes = new Set<string>();
    const rows: SheetRow[] = [];
    for (const item of submission.items) {
      if (seenCodes.has(item.code)) continue;
      seenCodes.add(item.code);
      const expected = expectedByCode.get(item.code);
      const captured = typeof item.expectedQuantity === "number";
      rows.push({
        code: item.code,
        name: expected?.name || item.name,
        unit: expected?.unit || item.unit || "",
        expectedQuantity: captured
          ? (item.expectedQuantity as number)
          : expected
            ? expected.expectedQuantity
            : null,
        countedQuantity: item.countedQuantity,
        unitPrice: captured ? (item.unitPrice ?? expected?.unitPrice ?? 0) : (expected?.unitPrice ?? 0),
        otherCounts: this.otherCountsFor(item.code, submission.staffUid),
      });
    }
    this.sheetRows = rows.sort((first, second) =>
      first.name.localeCompare(second.name, "vi", { sensitivity: "base" }),
    );
  }

  /**
   * Day summary for the review card: one row per product counted that day,
   * one count column per staff member (their LATEST sheet of the day) and a
   * cross-staff total — the "tổng kết sau kiểm kê" the manager asked for.
   * The total is a reporting sum only; it never feeds the final quantities.
   */
  private buildDaySummary(): void {
    // Summary semantics (owner decision 2026-11-23): the table totals
    // EVERY sheet submitted in the selected day or range — no
    // latest-sheet-wins replacement, so two sheets from the same person
    // on the same day both count.
    const staffByUid = new Map<string, { uid: string; name: string }>();
    for (const submission of this.daySubmissions) {
      if (!staffByUid.has(submission.staffUid)) {
        staffByUid.set(submission.staffUid, { uid: submission.staffUid, name: submission.staffName });
      }
    }
    const staff = Array.from(staffByUid.values());
    this.daySummaryStaff = staff;
    // Per staff member and code: the sum over all their submitted sheets.
    const sumsByStaff = new Map<string, Map<string, number>>();
    for (const submission of this.daySubmissions) {
      let sums = sumsByStaff.get(submission.staffUid);
      if (!sums) {
        sums = new Map<string, number>();
        sumsByStaff.set(submission.staffUid, sums);
      }
      for (const item of submission.items) {
        sums.set(item.code, (sums.get(item.code) ?? 0) + item.countedQuantity);
      }
    }
    this.summaryBaselineDateKey = this.baselineDateKey();
    const summaryStock = this.stockLabelFor(this.summaryBaselineDateKey);
    this.summaryStockMissing = summaryStock.missing;
    const expectedByCode = this.expectedMapFor(this.summaryBaselineDateKey);
    const capturedByCode = this.capturedStockByCode();
    const codes = new Set<string>();
    for (const sums of sumsByStaff.values()) {
      for (const code of sums.keys()) codes.add(code);
    }
    const captureNote =
      codes.size > 0 && capturedByCode.size >= codes.size
        ? "SL tồn kho lấy lúc hoàn thành phiếu."
        : capturedByCode.size > 0
          ? "Một số mã lấy SL tồn kho lúc hoàn thành phiếu."
          : "";
    this.summaryStockLabel = [captureNote, summaryStock.label].filter(Boolean).join(" ");
    const rows: DaySummaryRow[] = [];
    const duplicates: DuplicateRow[] = [];
    for (const code of codes) {
      const expected = expectedByCode.get(code);
      const captured = capturedByCode.get(code);
      const expectedQuantity = captured
        ? captured.expectedQuantity
        : expected
          ? expected.expectedQuantity
          : null;
      const anyItem = this.daySubmissions.flatMap((entry) => entry.items).find((entry) => entry.code === code);
      const counts = staff.map(({ uid }) => {
        const value = sumsByStaff.get(uid)?.get(code);
        return value === undefined ? null : value;
      });
      const totalCounted = counts.reduce((total: number, value) => total + (value ?? 0), 0);
      const difference = expectedQuantity !== null ? totalCounted - expectedQuantity : null;
      const unitPrice = captured ? captured.unitPrice || (expected?.unitPrice ?? 0) : (expected?.unitPrice ?? 0);
      const countedBy = staff
        .map((member, index) => ({ staffName: member.name, quantity: counts[index] }))
        .filter((entry): entry is { staffName: string; quantity: number } => entry.quantity !== null);
      rows.push({
        code,
        name: expected?.name || anyItem?.name || code,
        unit: expected?.unit || anyItem?.unit || "",
        expectedQuantity,
        counts,
        totalCounted,
        difference,
        unitPrice,
        differenceAmount: difference !== null && unitPrice > 0 ? difference * unitPrice : null,
        counterCount: countedBy.length,
      });
      if (countedBy.length > 1) {
        const quantities = countedBy.map((entry) => entry.quantity);
        const spread = Math.max(...quantities) - Math.min(...quantities);
        duplicates.push({
          code,
          name: expected?.name || anyItem?.name || code,
          unit: expected?.unit || anyItem?.unit || "",
          expectedQuantity,
          counts: countedBy,
          agrees: spread === 0,
          spread,
        });
      }
    }
    this.daySummaryRows = rows.sort((first, second) =>
      first.name.localeCompare(second.name, "vi", { sensitivity: "base" }),
    );
    this.duplicateRows = duplicates.sort(
      (first, second) =>
        Number(first.agrees) - Number(second.agrees) ||
        second.spread - first.spread ||
        first.name.localeCompare(second.name, "vi", { sensitivity: "base" }),
    );
  }

  /** How many of the day's duplicate codes the staff disagreed on. */
  get duplicateDisagreementCount(): number {
    return this.duplicateRows.filter((row) => !row.agrees).length;
  }

  /** Latest same-day count of a product by every OTHER staff member. */
  private otherCountsFor(code: string, excludeUid: string): { staffName: string; quantity: number }[] {
    const latestByStaff = new Map<string, { staffName: string; quantity: number }>();
    // daySubmissions are chronological: overwriting means the LAST sheet of a
    // staff member that day is the one that counts.
    for (const submission of this.daySubmissions) {
      if (submission.staffUid === excludeUid) continue;
      const item = submission.items.find((entry) => entry.code === code);
      if (item) {
        latestByStaff.set(submission.staffUid, {
          staffName: submission.staffName,
          quantity: item.countedQuantity,
        });
      }
    }
    return Array.from(latestByStaff.values());
  }

  /** Money difference of one sheet row; null when the system quantity or the price is unknown. */
  sheetRowDifferenceAmount(row: SheetRow): number | null {
    if (row.expectedQuantity === null || row.unitPrice <= 0) return null;
    return (row.countedQuantity - row.expectedQuantity) * row.unitPrice;
  }

  /** Total money difference of the open sheet (rows without a known price are skipped). */
  get sheetDifferenceTotal(): number {
    return this.sheetRows.reduce((total, row) => total + (this.sheetRowDifferenceAmount(row) ?? 0), 0);
  }

  /** True when another staff member counted this product differently the same day. */
  sheetRowDisagrees(row: SheetRow): boolean {
    return row.otherCounts.some((count) => count.quantity !== row.countedQuantity);
  }

  /** True when the sheet holds at least one product others counted differently. */
  sheetHasDisagreement(submission: CountSubmission): boolean {
    const seenCodes = new Set<string>();
    for (const item of submission.items) {
      if (seenCodes.has(item.code)) continue;
      seenCodes.add(item.code);
      const others = this.otherCountsFor(item.code, submission.staffUid);
      if (others.some((count) => count.quantity !== item.countedQuantity)) return true;
    }
    return false;
  }

  /**
   * Final quantities are per product per day: prefilled from the saved review
   * of the day when one exists, otherwise from products where every staff
   * count of the day agrees (never from disagreeing counts).
   */
  private async prepareFinalQuantities(): Promise<void> {
    this.finalQuantities = {};
    const codes = new Set<string>();
    for (const submission of this.daySubmissions) {
      for (const item of submission.items) codes.add(item.code);
    }
    const saved = await this.staffCountService
      .getFinalReview(this.selectedShopCode, this.reviewIdForSelectedDay())
      .catch(() => null);
    if (saved) {
      for (const item of saved.items) this.finalQuantities[item.code] = item.finalQuantity;
    }
    for (const code of codes) {
      if (code in this.finalQuantities) continue;
      const latestByStaff = new Map<string, number>();
      for (const submission of this.daySubmissions) {
        const item = submission.items.find((entry) => entry.code === code);
        if (item) latestByStaff.set(submission.staffUid, item.countedQuantity);
      }
      const quantities = Array.from(latestByStaff.values());
      this.finalQuantities[code] =
        quantities.length > 0 && quantities.every((quantity) => quantity === quantities[0])
          ? quantities[0]
          : null;
    }
  }

  /**
   * Admin view: products that still have stock at the shop but NO staff
   * sheet of the selected day counted — the "kiểm kê sót" list. Computed
   * once per review/catalog load and stored: as a template getter it was
   * re-filtered and re-sorted on every change-detection cycle and froze
   * the page (Page Unresponsive) on shops with ~2,000 catalog rows.
   */
  private computeUncountedProducts(): void {
    if (!this.reviewLoaded) {
      this.uncountedProducts = [];
      this.uncountedPreview = [];
      return;
    }
    const countedCodes = new Set<string>();
    for (const submission of this.daySubmissions) {
      for (const item of submission.items) countedCodes.add(item.code);
    }
    this.countedCodeCount = countedCodes.size;
    // Uncounted baseline: the selected day's frozen stock when it exists,
    // so a past day lists what had stock THAT day, not what has stock now.
    const snapshot = this.stockSnapshots.get(this.snapshotCacheKey(this.baselineDateKey()));
    const baseline = snapshot
      ? Object.entries(snapshot.items).map(([code, item]) => ({
          code,
          name: item.n || code,
          unit: item.u || "",
          expectedQuantity: Number(item.q) || 0,
        }))
      : this.catalogProducts.map((product) => ({
          code: product.code,
          name: product.name,
          unit: product.unit,
          expectedQuantity: product.expectedQuantity,
        }));
    this.uncountedProducts = baseline
      .filter((product) => product.expectedQuantity > 0 && !countedCodes.has(product.code))
      .sort((first, second) => first.name.localeCompare(second.name, "vi", { sensitivity: "base" }));
    this.uncountedUnits = Array.from(new Set(this.uncountedProducts.map((product) => product.unit))).sort((a, b) =>
      a.localeCompare(b, "vi", { sensitivity: "base" }),
    );
    this.applyUncountedFilters();
  }

  /** Recomputes the rendered preview from the full uncounted list + the active filters. */
  private applyUncountedFilters(): void {
    const codeQuery = normalizeFilterText(this.uncountedCodeFilter);
    const nameQuery = normalizeFilterText(this.uncountedNameFilter);
    const minQty = this.uncountedMinQty;
    this.uncountedFilterActive = Boolean(
      codeQuery || nameQuery || this.uncountedUnitFilter || (minQty !== null && minQty !== undefined && !Number.isNaN(minQty)),
    );
    const filtered = this.uncountedProducts.filter((product) => {
      if (codeQuery && !normalizeFilterText(product.code).includes(codeQuery)) return false;
      if (nameQuery && !normalizeFilterText(product.name).includes(nameQuery)) return false;
      if (this.uncountedUnitFilter && product.unit !== this.uncountedUnitFilter) return false;
      if (minQty !== null && minQty !== undefined && !Number.isNaN(minQty) && product.expectedQuantity < minQty) return false;
      return true;
    });
    this.filteredUncountedCount = filtered.length;
    this.uncountedPreview = filtered.slice(0, 200);
  }

  onUncountedFilterChange(): void {
    this.applyUncountedFilters();
  }

  clearUncountedFilters(): void {
    this.uncountedCodeFilter = "";
    this.uncountedNameFilter = "";
    this.uncountedUnitFilter = "";
    this.uncountedMinQty = null;
    this.applyUncountedFilters();
  }

  /** Counted quantity minus system stock; null while the stock side is unknown. */
  countDifferenceValue(row: SheetRow): number | null {
    if (row.expectedQuantity === null) return null;
    return row.countedQuantity - row.expectedQuantity;
  }

  countDifferenceText(row: SheetRow): string {
    const value = this.countDifferenceValue(row);
    return value === null ? "—" : this.formatSigned(value);
  }

  async saveFinalReview(): Promise<void> {
    if (this.staffMode || this.savingReview || this.daySubmissions.length === 0) return;
    this.savingReview = true;
    this.reviewNotice = "";
    this.submissionsError = "";
    try {
      const codes = new Set<string>();
      for (const submission of this.daySubmissions) {
        for (const item of submission.items) codes.add(item.code);
      }
      const review: FinalReview = {
        id: this.reviewIdForSelectedDay(),
        shopCode: this.selectedShopCode,
        reviewedBy: this.userName,
        reviewedAt: Date.now(),
        dateKey: this.reviewDate,
        items: Array.from(codes).map((code) => ({
          code,
          finalQuantity: this.finalQuantities[code] ?? null,
        })),
      };
      await this.staffCountService.saveFinalReview(review);
      this.reviewNotice = this.isDateRange && this.reviewDate !== this.reviewEndDate
        ? `Đã lưu số chốt từ ngày ${this.formatDisplayDate(this.reviewDate)} đến ngày ${this.formatDisplayDate(this.reviewEndDate)} cho ${this.selectedShopCode}.`
        : `Đã lưu số chốt ngày ${this.formatDisplayDate(this.reviewDate)} cho ${this.selectedShopCode}.`;
    } catch (error) {
      this.submissionsError = this.errorText(error);
    } finally {
      this.savingReview = false;
    }
  }

  /** Opens the export popup: one checkbox per sheet the file can contain. */
  openExportDialog(): void {
    if (this.staffMode || this.exporting || !this.reviewLoaded) return;
    const choices: { key: string; label: string; checked: boolean }[] = [];
    if (this.daySubmissions.length) {
      choices.push({ key: "doi-chieu", label: "Đối chiếu kiểm kê (tổng hợp theo mã)", checked: true });
      choices.push({ key: "danh-sach", label: "Danh sách phiếu (thông tin các account)", checked: true });
      for (const submission of this.daySubmissions) {
        const time = new Intl.DateTimeFormat("vi-VN", {
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(submission.completedAt));
        const codes = new Set(submission.items.map((item) => item.code)).size;
        choices.push({
          key: `phieu:${submission.id}`,
          label: `Phiếu của ${submission.staffName} — nộp ${time} · ${codes} mã`,
          checked: true,
        });
      }
    }
    choices.push({
      key: "chua-kiem-ke",
      label: `Chưa kiểm kê (${this.uncountedProducts.length} mã)`,
      checked: true,
    });
    this.exportChoices = choices;
    this.exportNotice = "";
    this.exportDialogOpen = true;
  }

  get exportSelectionCount(): number {
    return this.exportChoices.filter((choice) => choice.checked).length;
  }

  /** Export dialog: tick or untick every sheet choice at once. */
  setAllExportChoices(checked: boolean): void {
    for (const choice of this.exportChoices) choice.checked = checked;
  }

  async confirmExport(): Promise<void> {
    const selected = new Set(
      this.exportChoices.filter((choice) => choice.checked).map((choice) => choice.key),
    );
    this.exportDialogOpen = false;
    if (!selected.size) return;
    await this.runExport(selected);
  }

  private async runExport(selected: Set<string>): Promise<void> {
    if (this.staffMode || this.exporting || !this.reviewLoaded || !selected.size) return;
    this.exporting = true;
    this.errorMessage = "";
    try {
      const expectedByCode = this.expectedMapFor(this.baselineDateKey());
      const capturedByCode = this.capturedStockByCode();
      const staffNames = Array.from(new Set(this.daySubmissions.map((entry) => entry.staffName)));
      // Same rule as the on-screen summary: EVERY submitted sheet in the
      // selected day or range is summed, so the export matches the screen.
      const sumsByName = new Map<string, Map<string, number>>();
      for (const submission of this.daySubmissions) {
        let sums = sumsByName.get(submission.staffName);
        if (!sums) {
          sums = new Map<string, number>();
          sumsByName.set(submission.staffName, sums);
        }
        for (const item of submission.items) {
          sums.set(item.code, (sums.get(item.code) ?? 0) + item.countedQuantity);
        }
      }
      const codes = new Set<string>();
      for (const sums of sumsByName.values()) {
        for (const code of sums.keys()) codes.add(code);
      }
      const latestCount = (staffName: string, code: string): number | "" => {
        const value = sumsByName.get(staffName)?.get(code);
        return value === undefined ? "" : value;
      };
      const comparisonHighlightRows: number[] = [];
      const comparisonRows = Array.from(codes).map((code, codeIndex) => {
        const expected = expectedByCode.get(code);
        const captured = capturedByCode.get(code);
        const expectedQuantity = captured
          ? captured.expectedQuantity
          : expected
            ? expected.expectedQuantity
            : null;
        const unitPrice = captured
          ? captured.unitPrice || (expected?.unitPrice ?? 0)
          : (expected?.unitPrice ?? 0);
        const anyItem = this.daySubmissions
          .flatMap((entry) => entry.items)
          .find((entry) => entry.code === code);
        const record: Record<string, unknown> = {
          "Mã SP": code,
          "Tên SP": expected?.name || anyItem?.name || "",
          "Đơn vị": expected?.unit || anyItem?.unit || "",
          "SL tồn kho": expectedQuantity !== null ? expectedQuantity : "",
        };
        for (const staffName of staffNames) {
          record[`SL đếm - ${staffName}`] = latestCount(staffName, code);
        }
        const countedValues = staffNames
          .map((staffName) => latestCount(staffName, code))
          .filter((value): value is number => typeof value === "number");
        if (new Set(countedValues).size > 1) comparisonHighlightRows.push(codeIndex);
        record["Tổng NV đếm"] = countedValues.length
          ? countedValues.reduce((total, value) => total + value, 0)
          : "";
        record["Đơn giá"] = unitPrice > 0 ? unitPrice : "";
        record["Tiền chênh (tổng)"] =
          expectedQuantity !== null && unitPrice > 0 && typeof record["Tổng NV đếm"] === "number"
            ? ((record["Tổng NV đếm"] as number) - expectedQuantity) * unitPrice
            : "";
        return record;
      });
      const sheetRows = this.daySubmissions.map((submission) => {
        const total = new Set(submission.items.map((item) => item.code)).size;
        return {
          "Nhân viên": submission.staffName,
          "Tài khoản": submission.staffUid,
          "Giờ nộp": new Intl.DateTimeFormat("vi-VN", {
            hour: "2-digit",
            minute: "2-digit",
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          }).format(new Date(submission.completedAt)),
          "Số mã đã đếm": total,
        };
      });
      const uncountedRows = this.uncountedProducts.map((product) => ({
        "Mã SP": product.code,
        "Tên SP": product.name,
        "Đơn vị": product.unit,
        "SL tồn kho": product.expectedQuantity,
      }));
      // One sheet per submitted sheet, named after its staff member, so
      // each person's counts can be read on their own tab.
      const usedSheetNames = new Set<string>(["Đối chiếu kiểm kê", "Phiếu kiểm kê", "Chưa kiểm kê"]);
      const submissionSheets = this.daySubmissions.map((submission) => {
        const time = new Intl.DateTimeFormat("vi-VN", {
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(submission.completedAt)).replace(":", "h");
        let sheetName = `Phiếu ${submission.staffName} ${time}`.replace(/[\\/?*[\]:]/g, "-").slice(0, 31);
        if (usedSheetNames.has(sheetName)) sheetName = `${sheetName.slice(0, 27)} (2)`;
        usedSheetNames.add(sheetName);
        const rowsByCode = new Map<string, Record<string, unknown>>();
        const sheetExpectedByCode = this.expectedMapFor(this.dateKeyOf(submission.completedAt));
        for (const item of submission.items) {
          const expected = sheetExpectedByCode.get(item.code);
          const expectedQuantity =
            typeof item.expectedQuantity === "number"
              ? item.expectedQuantity
              : expected
                ? expected.expectedQuantity
                : null;
          rowsByCode.set(item.code, {
            "Mã SP": item.code,
            "Tên sản phẩm": expected?.name || item.name || "",
            "Đơn vị": expected?.unit || item.unit || "",
            "SL tồn kho": expectedQuantity !== null ? expectedQuantity : "",
            "SL đếm": item.countedQuantity,
            "Lệch (đếm - tồn)": expectedQuantity !== null ? item.countedQuantity - expectedQuantity : "",
          });
        }
        const highlightRows: number[] = [];
        Array.from(rowsByCode.keys()).forEach((code, index) => {
          const item = [...submission.items]
            .reverse()
            .find((entry) => entry.code === code);
          if (
            item &&
            this.otherCountsFor(code, submission.staffUid).some(
              (count) => count.quantity !== item.countedQuantity,
            )
          ) {
            highlightRows.push(index);
          }
        });
        return {
          key: submission.id,
          name: sheetName,
          data: Array.from(rowsByCode.values()),
          highlightRows,
        };
      });
      const sheets: { name: string; data: Record<string, any>[]; highlightRows?: number[] }[] = [];
      if (selected.has("doi-chieu"))
        sheets.push({
          name: "Đối chiếu kiểm kê",
          data: comparisonRows,
          highlightRows: comparisonHighlightRows,
        });
      if (selected.has("danh-sach")) sheets.push({ name: "Phiếu kiểm kê", data: sheetRows });
      for (const sheet of submissionSheets) {
        if (selected.has(`phieu:${sheet.key}`))
          sheets.push({ name: sheet.name, data: sheet.data, highlightRows: sheet.highlightRows });
      }
      if (selected.has("chua-kiem-ke")) sheets.push({ name: "Chưa kiểm kê", data: uncountedRows });
      if (!sheets.length) return;
      const dateSuffix = this.isDateRange && this.reviewDate !== this.reviewEndDate
        ? `${this.reviewDate}_den_${this.reviewEndDate}`
        : this.reviewDate;
      await this.excelExportService.exportSheetsToExcel(
        sheets,
        `Doi-chieu-kiem-ke-${this.selectedShopCode}-${dateSuffix}.xlsx`,
      );
      this.exportNotice = `Đã xuất file Excel: ${sheets.length} trang (${sheets.map((sheet) => sheet.name).join(", ")}).`;
    } catch (error) {
      this.errorMessage = `Không xuất được báo cáo Excel: ${this.errorText(error)}`;
    } finally {
      this.exporting = false;
    }
  }

  formatSigned(value: number): string {
    return `${value > 0 ? "+" : ""}${new Intl.NumberFormat("vi-VN", {
      maximumFractionDigits: 3,
    }).format(value)}`;
  }

  formatMoney(value: number): string {
    return new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 }).format(value);
  }

  private async initialize(): Promise<void> {
    this.loading = true;
    try {
      const staffSession = this.staffAuthService.getSession();
      if (staffSession && !this.upharmaService.isAuthenticated()) {
        await this.initializeStaffMode(staffSession.uid, staffSession.displayName, staffSession.shops);
        return;
      }
      const login: LoginResponse = this.upharmaService.ensureLogin();
      this.userId = login.UserInfo.uPharmaID;
      this.userName = login.UserInfo.FullName || "";
      this.userEmail = login.UserInfo.Email || "";
      this.shops = this.upharmaService.getActiveShops();
      if (this.shops.length === 0) {
        throw new Error("Tài khoản chưa có nhà thuốc đang hoạt động.");
      }
      this.selectedShopCode = this.shops[0].ShopCode;
      this.loadSavedSessions();
      await this.loadProductCatalog();
      if (!this.staffMode) {
        this.loadShopSubmissionsForCalendar();
      }
      // Deep link: opening the page with ?phieu=<id> loads the review and
      // selects that sheet without the manager pressing "Tai phieu" first.
      // The snapshot is read as a fallback: at boot the queryParamMap
      // subscription can emit an empty map before the real one.
      const deepLinkSheetId = this.sheetParamId || this.route.snapshot.queryParamMap.get("phieu");
      if (deepLinkSheetId && !this.reviewLoaded) {
        this.sheetParamId = deepLinkSheetId;
        void this.loadSubmissions();
      }
    } catch (error) {
      this.errorMessage = this.errorText(error);
    } finally {
      this.loading = false;
    }
  }

  /**
   * Staff mode entry point: the counter sees only their assigned shops and
   * the slim per-shop catalog (code + name + unit). System quantities and
   * prices are never fetched in this mode.
   */
  private async initializeStaffMode(uid: string, displayName: string, shopCodes: string[]): Promise<void> {
    this.staffMode = true;
    this.staffUid = uid;
    this.userName = displayName || "Nhân viên kiểm kê";
    const index = await this.staffCountService
      .getShopCatalogIndex()
      .catch((): Record<string, ShopCatalogIndexEntry> => ({}));
    this.shops = shopCodes.map((code) => ({
      ShopCode: code,
      ShopName: index[code]?.name || code,
    }));
    if (this.shops.length === 0) {
      throw new Error("Tài khoản chưa được phân shop kiểm kê nào. Liên hệ quản lý.");
    }
    this.selectedShopCode = this.shops[0].ShopCode;
    this.loadSavedSessions();
    await this.loadProductCatalog();
    await this.restoreServerDrafts();
    await this.retryPendingSubmissions();
  }

  private async loadStaffCatalog(): Promise<void> {
    this.loading = true;
    this.errorMessage = "";
    this.catalogStatus = "";
    try {
      const catalog = await this.staffCountService.getShopCatalog(this.selectedShopCode);
      const items = catalog?.items || [];
      const globalItems = await this.staffCountService.getGlobalCatalog().catch(() => []);
      // Shop catalogs written by older sync runs may carry no unit at all;
      // the system-wide catalog has the real unit (Viên, Gói, Hộp...), so
      // fill any missing one from there by product code.
      const unitByCode = new Map(globalItems.map((item) => [item.c, item.u || ""]));
      this.catalogProducts = items.map((item) => ({
        code: item.c,
        name: item.n || item.c,
        unit: item.u || unitByCode.get(item.c) || "",
        expectedQuantity: 0,
        unitPrice: 0,
        countedQuantity: null,
      }));
      const inShopCodes = new Set(items.map((item) => item.c));
      this.extraCatalogProducts = globalItems
        .filter((item) => !inShopCodes.has(item.c))
        .map((item) => ({
          code: item.c,
          name: item.n || item.c,
          unit: item.u || "",
          expectedQuantity: 0,
          unitPrice: 0,
          countedQuantity: null,
          outsideCatalog: true,
        }));
      if (items.length === 0) {
        this.catalogStatus = `Chưa có danh mục sản phẩm cho ${this.selectedShopCode}. Danh mục được tạo ở lần đồng bộ kế tiếp.`;
      } else {
        const updatedText = catalog?.updatedAt
          ? ` · cập nhật ${new Intl.DateTimeFormat("vi-VN", {
              hour: "2-digit",
              minute: "2-digit",
              day: "2-digit",
              month: "2-digit",
            }).format(new Date(catalog.updatedAt))}`
          : "";
        this.catalogStatus = `Danh mục gồm ${items.length} sản phẩm đang có hàng tại ${this.selectedShopCode}${updatedText}. Chỉ gồm mã và tên sản phẩm để kiểm kê.`;
      }
    } catch (error) {
      this.catalogProducts = [];
      this.extraCatalogProducts = [];
      this.errorMessage = this.errorText(error);
    } finally {
      this.loading = false;
    }
  }

  private async loadProductCatalog(): Promise<void> {
    if (this.staffMode) {
      await this.loadStaffCatalog();
      return;
    }
    const login = this.upharmaService.getSession();
    if (!login || !this.selectedShopCode) return;
    this.loading = true;
    this.errorMessage = "";
    this.catalogStatus = "";

    let cache: InventoryCacheRecord | null = null;
    try {
      cache = await this.readInventoryCache(login);
    } catch (error) {
      console.warn("Không đọc được cache tồn kho; sẽ tải dữ liệu mới:", error);
    }

    try {
      let rows = (cache?.data?.data || []).filter(
        (row) => String(row["__shopCode"] || row["ShopCode"] || row["StoreCode"] || "") === this.selectedShopCode,
      );
      let fetchedFromApi = false;
      let cacheWriteFailed = false;
      if (rows.length === 0) {
        this.catalogStatus = "Đang tải dữ liệu tồn kho để chuẩn bị kiểm kê...";
        const inventoryData = await this.upharmaService.loadInventoryResource({
          forceRefresh: true,
          shopCodes: this.shops.map((shop) => shop.ShopCode),
        });
        rows = (inventoryData.data || []).filter(
          (row) => String(row["__shopCode"] || row["ShopCode"] || row["StoreCode"] || "") === this.selectedShopCode,
        );
        const selectedShopFailure = inventoryData.failedShops?.find((failure) =>
          failure === this.selectedShopCode || failure.startsWith(`${this.selectedShopCode}:`),
        );
        if (rows.length === 0 && selectedShopFailure) {
          throw new Error(`Không tải được tồn kho của ${this.selectedShopCode}: ${selectedShopFailure}`);
        }

        if (inventoryData.data?.length) {
          try {
            await this.writeInventoryCache({
              cacheKey: this.inventoryCacheKey(login),
              data: inventoryData,
              savedAt: Date.now(),
            });
          } catch (error) {
            console.error("Đã tải được tồn kho nhưng không lưu được cache dùng chung:", error);
            cacheWriteFailed = true;
          }
        }
        fetchedFromApi = true;
      }

      this.catalogProducts = this.aggregateProducts(rows);
      // If the day's sheets were loaded before the catalog arrived, the
      // uncounted list can only be computed now that both sides exist.
      if (this.reviewLoaded) this.computeUncountedProducts();
      // The shared on-device cache is trusted as-is when the shop has any
      // rows, so a cache written before a sync added products (new codes,
      // new stock) would keep the counting catalog stale forever - the
      // inventory page revalidates in the background, this page must too.
      // Past 30 minutes, refresh behind the scenes and swap the catalog in.
      if (!fetchedFromApi && cache?.savedAt && Date.now() - cache.savedAt > 30 * 60 * 1000) {
        void this.refreshManagerCatalogInBackground(login);
      }
      if (this.catalogProducts.length === 0) {
        this.catalogStatus = `Không có sản phẩm tồn kho để kiểm kê tại ${this.selectedShopCode}.`;
      } else if (fetchedFromApi) {
        this.catalogStatus = cacheWriteFailed
          ? `Đã tải ${this.catalogProducts.length} sản phẩm cho ${this.selectedShopCode}, nhưng không lưu được cache trên thiết bị.`
          : `Đã tải ${this.catalogProducts.length} sản phẩm tồn kho cho ${this.selectedShopCode}.`;
      } else if (cache?.savedAt) {
        this.catalogStatus = `Danh mục lấy từ dữ liệu tồn kho đã lưu lúc ${new Intl.DateTimeFormat("vi-VN", {
          hour: "2-digit",
          minute: "2-digit",
          day: "2-digit",
          month: "2-digit",
        }).format(new Date(cache.savedAt))}.`;
      } else {
        this.catalogStatus = "Danh mục lấy từ dữ liệu tồn kho đã lưu trên thiết bị.";
      }
    } catch (error) {
      this.catalogProducts = [];
      this.errorMessage = this.errorText(error);
    } finally {
      this.loading = false;
    }
  }

  private catalogRefreshInFlight = false;

  /** Background revalidation of the manager counting catalog (see loadCatalog). */
  private async refreshManagerCatalogInBackground(login: LoginResponse): Promise<void> {
    if (this.catalogRefreshInFlight) return;
    this.catalogRefreshInFlight = true;
    const shopAtStart = this.selectedShopCode;
    try {
      const inventoryData = await this.upharmaService.loadInventoryResource({
        forceRefresh: true,
        shopCodes: this.shops.map((shop) => shop.ShopCode),
      });
      if (this.selectedShopCode !== shopAtStart || !inventoryData.data?.length) return;
      try {
        await this.writeInventoryCache({
          cacheKey: this.inventoryCacheKey(login),
          data: inventoryData,
          savedAt: Date.now(),
        });
      } catch (error) {
        console.warn("Đã tải được tồn kho mới nhưng không lưu được cache dùng chung:", error);
      }
      const rows = (inventoryData.data || []).filter(
        (row) => String(row["__shopCode"] || row["ShopCode"] || row["StoreCode"] || "") === shopAtStart,
      );
      if (!rows.length) return;
      const fresh = this.aggregateProducts(rows);
      const changed =
        fresh.length !== this.catalogProducts.length ||
        fresh.some(
          (product, index) =>
            product.code !== this.catalogProducts[index]?.code ||
            product.expectedQuantity !== this.catalogProducts[index]?.expectedQuantity,
        );
      this.catalogProducts = fresh;
      if (this.reviewLoaded) {
        this.computeUncountedProducts();
        this.buildDaySummary();
      }
      if (changed) {
        this.catalogStatus = `Danh mục vừa được cập nhật từ dữ liệu tồn kho mới nhất: ${fresh.length} sản phẩm cho ${shopAtStart}.`;
      }
    } catch (error) {
      console.warn("Không làm mới được danh mục kiểm kê trong nền:", error);
    } finally {
      this.catalogRefreshInFlight = false;
    }
  }

  private aggregateProducts(rows: RawRecord[]): CountProduct[] {
    const productsByCode = new Map<string, CountProduct>();
    for (const [index, rawRow] of rows.entries()) {
      const item = normalizeInventoryRow(rawRow, index);
      if (!item.productCode) continue;

      const quantity = parseNumericValue(item.quantity);
      const unitPrice = parseNumericValue(item.price);
      const existing = productsByCode.get(item.productCode);
      if (existing) {
        existing.expectedQuantity += quantity;
        if (existing.unitPrice === 0 && unitPrice > 0) existing.unitPrice = unitPrice;
      } else {
        productsByCode.set(item.productCode, {
          code: item.productCode,
          name: item.productName || item.productCode,
          unit: item.unit,
          expectedQuantity: quantity,
          unitPrice,
          countedQuantity: null,
        });
      }
    }
    return Array.from(productsByCode.values()).sort((first, second) =>
      first.name.localeCompare(second.name, "vi", { sensitivity: "base" }),
    );
  }

  private async readInventoryCache(login: LoginResponse): Promise<InventoryCacheRecord | null> {
    const cacheKey = this.inventoryCacheKey(login);
    const db = await this.openInventoryCacheDb();

    return new Promise<InventoryCacheRecord | null>((resolve, reject) => {
      if (!db.objectStoreNames.contains("inventory")) {
        db.close();
        resolve(null);
        return;
      }
      const transaction = db.transaction("inventory", "readonly");
      const request = transaction.objectStore("inventory").get(cacheKey);
      request.onsuccess = () => {
        db.close();
        resolve((request.result as InventoryCacheRecord | undefined) || null);
      };
      request.onerror = () => {
        db.close();
        reject(request.error);
      };
    });
  }

  private inventoryCacheKey(login: LoginResponse): string {
    const shopCodes = this.shops.map((shop) => shop.ShopCode).join(",");
    return `inventory_new:${login.UserInfo.uPharmaID}:${shopCodes}:v2`;
  }

  private async writeInventoryCache(record: InventoryCacheRecord): Promise<void> {
    if (!record.data?.data?.length) return;
    record = await this.carryOverFailedShops(record);
    const db = await this.openInventoryCacheDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("inventory", "readwrite");
        const request = transaction.objectStore("inventory").put(record);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error || new Error("Không lưu được dữ liệu tồn kho."));
      });
    } finally {
      db.close();
    }
  }

  /**
   * A refresh that failed for some shops must not poison the shared cache:
   * rows of the failed shops are carried over from the previous cache
   * record, so the cache never loses a shop it already had.
   */
  private async carryOverFailedShops(record: InventoryCacheRecord): Promise<InventoryCacheRecord> {
    const failedShopCodes = new Set(
      (((record.data as unknown as { failedShops?: unknown[] })?.failedShops || []) as unknown[])
        .map((failure) => String(failure).split(":")[0].trim())
        .filter(Boolean),
    );
    if (!failedShopCodes.size) return record;
    try {
      const existing = await this.readInventoryCacheRecord(record.cacheKey);
      const oldRows = existing?.data?.data || [];
      if (!oldRows.length) return record;
      const shopOf = (row: RawRecord) => String(row["__shopCode"] || row["ShopCode"] || row["StoreCode"] || "");
      const newShops = new Set((record.data.data || []).map(shopOf));
      const carried = oldRows.filter((row) => failedShopCodes.has(shopOf(row)) && !newShops.has(shopOf(row)));
      if (!carried.length) return record;
      return { ...record, data: { ...record.data, data: [...(record.data.data || []), ...carried] } };
    } catch (error) {
      console.warn("Không hợp nhất được dữ liệu shop tải lỗi vào cache:", error);
      return record;
    }
  }

  private async readInventoryCacheRecord(cacheKey: string): Promise<InventoryCacheRecord | null> {
    const db = await this.openInventoryCacheDb();
    return new Promise<InventoryCacheRecord | null>((resolve, reject) => {
      if (!db.objectStoreNames.contains("inventory")) {
        db.close();
        resolve(null);
        return;
      }
      const transaction = db.transaction("inventory", "readonly");
      const request = transaction.objectStore("inventory").get(cacheKey);
      request.onsuccess = () => {
        db.close();
        resolve((request.result as InventoryCacheRecord | undefined) || null);
      };
      request.onerror = () => {
        db.close();
        reject(request.error);
      };
    });
  }

  private openInventoryCacheDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Đọc dữ liệu tồn kho đã lưu quá thời gian chờ.")), 3000);
      const request = indexedDB.open("upharma-cache", 1);
      request.onblocked = () => {
        clearTimeout(timer);
        reject(new Error("Bộ nhớ dữ liệu tồn kho đang được trình duyệt khóa."));
      };
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("inventory")) {
          db.createObjectStore("inventory", { keyPath: "cacheKey" });
        }
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        resolve(request.result);
      };
      request.onerror = () => {
        clearTimeout(timer);
        reject(request.error || new Error("Không mở được bộ nhớ tồn kho trên thiết bị."));
      };
    });
  }

  /**
   * Where counting sessions persist on this device. Staff sessions use
   * sessionStorage by request: drafts survive a refresh but are gone when
   * the tab/browser closes, so nothing counting-related lingers on a shared
   * device. The manager's own sessions keep using localStorage.
   */
  private sessionsStore(): Storage {
    return this.staffMode ? sessionStorage : localStorage;
  }

  private loadSavedSessions(): void {
    const storageKey = this.sessionsStorageKey();
    try {
      // One-time move of staff drafts written by older builds to
      // localStorage, so an in-progress count is not lost on upgrade.
      if (this.staffMode && !sessionStorage.getItem(storageKey)) {
        const legacy = localStorage.getItem(storageKey);
        if (legacy) {
          sessionStorage.setItem(storageKey, legacy);
          localStorage.removeItem(storageKey);
        }
      }
      const rawSessions = this.sessionsStore().getItem(storageKey);
      const savedSessions = rawSessions ? (JSON.parse(rawSessions) as CountSession[]) : [];
      let migrated = false;
      this.sessions = savedSessions.map((session) => {
        if (session.productSelection === "selected") return session;
        migrated = true;
        return {
          ...session,
          productSelection: "selected",
          products: (session.products || []).filter((product) => product.countedQuantity !== null),
        };
      });
      if (migrated) this.saveSessions();
    } catch (error) {
      this.errorMessage = `Không đọc được phiên kiểm kê đã lưu: ${this.errorText(error)}`;
      this.sessions = [];
    }
  }

  private saveSessions(sessions = this.sessions): boolean {
    if (!this.selectedShopCode) return false;
    try {
      const sessionsForShop = sessions.filter((session) => session.shopCode === this.selectedShopCode);
      this.sessionsStore().setItem(this.sessionsStorageKey(), JSON.stringify(sessionsForShop));
      if (this.staffMode) localStorage.removeItem(this.sessionsStorageKey());
      return true;
    } catch (error) {
      this.errorMessage = `Không lưu được phiên kiểm kê trên thiết bị: ${this.errorText(error)}`;
      return false;
    }
  }

  private sessionsStorageKey(): string {
    const ownerKey = this.staffMode ? `staff-${this.staffUid}` : String(this.userId);
    return `upharma_inventory_count:${ownerKey}:${this.selectedShopCode}`;
  }

  private errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
