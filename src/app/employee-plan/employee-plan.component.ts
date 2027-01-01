import { CommonModule } from "@angular/common";
import { Component, HostListener, OnInit } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { UpharmaService } from "../upharma.service";

interface EmployeePlanItem {
  RowID: number;
  uPharmaID: number;
  EmployeeName: string;
  EmployeeCode: string;
  ShopCode: string;
  MonthS: number;
  YearS: number;
  Amount: number;
  QuantityInvoice: number;
  QuantityCusNew: number;
  QuantityCus: number;
  PointRatio: number;
  AmountR: number;
  QuantityInvoiceR: number;
  QuantityCusNewR: number;
  QuantityCusR: number;
  PointRatioR: number;
  TimeCreate: string;
  CreateID: number;
  TimeModify: string;
  ModifyID: number;
  TimeApprove: string;
  ApproveID: number;
  ApproveName: string;
  TimeApprove2: string;
  ApproveID2: number;
  Status: number;
  InvoiceKD: number;
  ImageKD: number;
}

interface EmployeePlanResponse {
  RespCode: number;
  RespText: string;
  EmployeePlanLst: EmployeePlanItem[];
}

interface EmployeePlanDetailSection {
  title: string;
  fields: { key: keyof EmployeePlanItem; label: string }[];
}

interface ShopPlanTab {
  shopCode: string;
  shopName: string;
  loading: boolean;
  loaded: boolean;
  loadedMonth: number | null;
  loadedYear: number | null;
  respCode: number | null;
  respText: string;
  errorText: string;
  items: EmployeePlanItem[];
}

@Component({
  selector: "app-employee-plan",
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: "./employee-plan.component.html",
  styleUrls: ["./employee-plan.component.css"],
})
export class EmployeePlanComponent implements OnInit {
  readonly endpoint = "/EmployeePlan/GetEmployeePlanLst";
  readonly monthOptions = Array.from({ length: 12 }, (_, index) => index + 1);
  readonly yearOptions = Array.from({ length: 7 }, (_, index) => new Date().getFullYear() - 3 + index);
  selectedMonth = 2;
  selectedYear = 2027;
  tabs: ShopPlanTab[] = [];
  activeShopCode = "";
  selectedEmployee: EmployeePlanItem | null = null;
  readonly detailSections: EmployeePlanDetailSection[] = [
    {
      title: "Nhân viên và kỳ",
      fields: [
        { key: "RowID", label: "Mã bản ghi" },
        { key: "uPharmaID", label: "Mã người dùng" },
        { key: "EmployeeName", label: "Họ tên" },
        { key: "EmployeeCode", label: "Mã nhân viên" },
        { key: "ShopCode", label: "Mã nhà thuốc" },
        { key: "MonthS", label: "Tháng" },
        { key: "YearS", label: "Năm" },
      ],
    },
    {
      title: "Chỉ tiêu",
      fields: [
        { key: "Amount", label: "Doanh số mục tiêu" },
        { key: "QuantityInvoice", label: "Số hóa đơn mục tiêu" },
        { key: "QuantityCusNew", label: "Khách hàng mới mục tiêu" },
        { key: "QuantityCus", label: "Khách hàng mục tiêu" },
        { key: "PointRatio", label: "Hệ số mục tiêu" },
      ],
    },
    {
      title: "Kết quả thực tế",
      fields: [
        { key: "AmountR", label: "Doanh số thực tế" },
        { key: "QuantityInvoiceR", label: "Số hóa đơn thực tế" },
        { key: "QuantityCusNewR", label: "Khách hàng mới thực tế" },
        { key: "QuantityCusR", label: "Khách hàng thực tế" },
        { key: "PointRatioR", label: "Hệ số thực tế" },
        { key: "InvoiceKD", label: "Hóa đơn KD" },
        { key: "ImageKD", label: "Ảnh KD" },
      ],
    },
    {
      title: "Tạo và cập nhật",
      fields: [
        { key: "TimeCreate", label: "Thời gian tạo" },
        { key: "CreateID", label: "Người tạo (ID)" },
        { key: "TimeModify", label: "Thời gian cập nhật" },
        { key: "ModifyID", label: "Người cập nhật (ID)" },
      ],
    },
    {
      title: "Phê duyệt",
      fields: [
        { key: "Status", label: "Trạng thái (mã)" },
        { key: "TimeApprove", label: "Thời gian duyệt" },
        { key: "ApproveID", label: "Người duyệt (ID)" },
        { key: "ApproveName", label: "Người duyệt" },
        { key: "TimeApprove2", label: "Thời gian duyệt cấp 2" },
        { key: "ApproveID2", label: "Người duyệt cấp 2 (ID)" },
      ],
    },
  ];

  constructor(private readonly upharmaService: UpharmaService) {}

  ngOnInit(): void {
    this.initTabs();
    void this.loadActiveShop();
  }

  get activeTab(): ShopPlanTab | undefined {
    return this.tabs.find((tab) => tab.shopCode === this.activeShopCode);
  }

  get shopTargetAmount(): number {
    return this.activeTab?.items.reduce((sum, item) => sum + (Number(item.Amount) || 0), 0) || 0;
  }

  get shopActualAmount(): number {
    return this.activeTab?.items.reduce((sum, item) => sum + (Number(item.AmountR) || 0), 0) || 0;
  }

  get shopTargetPoints(): number {
    return this.activeTab?.items.reduce((sum, item) => sum + (Number(item.PointRatio) || 0), 0) || 0;
  }

  get shopActualPoints(): number {
    return this.activeTab?.items.reduce((sum, item) => sum + (Number(item.PointRatioR) || 0), 0) || 0;
  }

  private initTabs(): void {
    const shops = this.upharmaService.getActiveShops();
    this.tabs = shops.map((shop) => ({
      shopCode: shop.ShopCode,
      shopName: shop.ShopName,
      loading: false,
      loaded: false,
      loadedMonth: null,
      loadedYear: null,
      respCode: null,
      respText: "",
      errorText: "",
      items: [],
    }));

    if (!this.activeShopCode || !this.tabs.some((tab) => tab.shopCode === this.activeShopCode)) {
      this.activeShopCode = this.tabs.some((tab) => tab.shopCode === "SHOP0097")
        ? "SHOP0097"
        : this.tabs[0]?.shopCode || "";
    }
  }

  hasLoadingTabs(): boolean {
    return this.tabs.some((tab) => tab.loading);
  }

  selectShop(shopCode: string): void {
    if (this.hasLoadingTabs()) {
      return;
    }

    this.activeShopCode = shopCode;
    void this.loadActiveShop();
  }

  async loadActiveShop(forceRefresh = false): Promise<void> {
    if (this.hasLoadingTabs()) {
      return;
    }

    const tab = this.activeTab;
    if (
      !tab ||
      (tab.loaded && tab.loadedMonth === this.selectedMonth && tab.loadedYear === this.selectedYear && !forceRefresh)
    ) {
      return;
    }

    const session = this.upharmaService.ensureLogin();
    const month = this.selectedMonth;
    const year = this.selectedYear;
    tab.loading = true;
    tab.errorText = "";
    tab.items = [];
    tab.respCode = null;
    tab.respText = "";

    try {
      const response = await this.upharmaService.callEndpoint<EmployeePlanResponse>(this.endpoint, {
        Month: month,
        Year: year,
        Token: session.Token,
        uPharmaID: String(session.UserInfo.uPharmaID),
        ShopCode: tab.shopCode,
      }, { forceRefresh });

      tab.items = Array.isArray(response.EmployeePlanLst) ? response.EmployeePlanLst : [];
      tab.respCode = response.RespCode;
      tab.respText = response.RespText;
    } catch (error) {
      tab.errorText = error instanceof Error ? error.message : String(error);
    } finally {
      tab.loading = false;
      tab.loaded = true;
      tab.loadedMonth = month;
      tab.loadedYear = year;
    }
  }

  formatNumber(value: number): string {
    return new Intl.NumberFormat("vi-VN", {
      maximumFractionDigits: 0,
      minimumFractionDigits: 0,
    }).format(value || 0);
  }

  getProjectedValue(actualValue: number): number {
    const now = new Date();
    const isCurrentMonth = this.selectedYear === now.getFullYear() && this.selectedMonth === now.getMonth() + 1;
    if (!isCurrentMonth) {
      return Number(actualValue) || 0;
    }

    const completedDays = Math.max(1, now.getDate() - 1);
    const totalDays = new Date(this.selectedYear, this.selectedMonth, 0).getDate();
    return (Number(actualValue) || 0) / completedDays * totalDays;
  }

  buildProjectionHint(actualValue: number): string {
    const now = new Date();
    const isCurrentMonth = this.selectedYear === now.getFullYear() && this.selectedMonth === now.getMonth() + 1;
    if (!isCurrentMonth) {
      return `Giữ nguyên số thực tế ${this.formatNumber(actualValue)}.`;
    }

    const completedDays = Math.max(1, now.getDate() - 1);
    const totalDays = new Date(this.selectedYear, this.selectedMonth, 0).getDate();
    return `${this.formatNumber(actualValue)} / ${completedDays} x ${totalDays} ngày.`;
  }

  getWeightedPointRatio(item: EmployeePlanItem): number {
    const numerator = (Number(item.PointRatioR) || 0) * 1000;
    const denominator = Number(item.AmountR) || 0;
    if (!denominator) {
      return 0;
    }

    return (numerator / denominator) * 100;
  }

  formatPercent(value: number): string {
    return `${Math.round(value)}%`;
  }

  openEmployeeDetails(item: EmployeePlanItem): void {
    this.selectedEmployee = item;
  }

  closeEmployeeDetails(): void {
    this.selectedEmployee = null;
  }

  formatDetailValue(value: unknown): string {
    if (value === "") {
      return "(để trống)";
    }
    if (value === null) {
      return "null";
    }
    return value === undefined ? "—" : String(value);
  }

  @HostListener("document:keydown.escape")
  onEscapeKey(): void {
    this.closeEmployeeDetails();
  }
}
