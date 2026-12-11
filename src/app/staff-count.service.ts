import { Injectable } from "@angular/core";
import { environment } from "../environments/environment";
import { normalizeInventoryRow, parseNumericValue } from "./inventory-utils";

/**
 * Realtime Database access for the staff inventory-count feature.
 *
 * Data layout (see database.rules.json):
 * - `shop_catalog/{shopCode}`: slim per-shop catalog written by the sync
 *   script, items are `{ c: code, n: name, u: unit }` for products whose total
 *   stock at that shop is > 0. Never contains quantities or prices.
 * - `shop_catalog_index`: `{ [shopCode]: { name, count, updatedAt } }`, used to
 *   label the shops a staff member may count.
 * - `product_catalog`: the existing system-wide slim catalog (public read),
 *   used so staff can also count a product they find on the shelf even when
 *   the system shows it out of stock at their shop.
 * - `count_drafts/{shopCode}/{staffUid}/{sessionId}`: the live mirror of a
 *   sheet still being counted — one node per counted product, written the
 *   moment the staffer saves that product, plus the quantity sheet left
 *   open mid-typing (`wip`). A browser reload or a discarded Safari tab can
 *   no longer lose a count: on the next visit the draft is restored from
 *   the server. Completing the sheet deletes its draft.
 * - `count_submissions/{shopCode}/{sessionId}`: one submitted count sheet per
 *   staff member. The app never shows a staff member anyone else's sheet
 *   (blind cross-counting); only the manager's review panel reads them all.
 * - `count_final_reviews/{shopCode}/{reviewId}`: the manager's confirmed final
 *   quantity per product after reviewing the staff counts.
 */

export interface ShopCatalogItem {
  c: string;
  n: string;
  u: string;
}

export interface ShopCatalog {
  shopName: string;
  updatedAt: number;
  items: ShopCatalogItem[];
}

export interface ShopCatalogIndexEntry {
  name: string;
  count: number;
  updatedAt: number;
}

export interface CountSubmissionItem {
  code: string;
  name: string;
  unit: string;
  countedQuantity: number;
  outsideCatalog?: boolean;
  /**
   * System stock captured the moment the sheet was completed and frozen
   * into the submission, so the manager's comparison never drifts when
   * stock moves afterwards. Absent on sheets submitted before this
   * existed or when the capture fetch failed (offline submit).
   */
  expectedQuantity?: number;
  /** Unit price at capture time (for the money difference). */
  unitPrice?: number;
}

export interface CountSubmission {
  id: string;
  staffUid: string;
  staffName: string;
  shopCode: string;
  shopName: string;
  createdAt: number;
  completedAt: number;
  /** When the frozen per-item stock was captured (normally right at completion). */
  stockCapturedAt?: number;
  items: CountSubmissionItem[];
}

/** The manager's per-product verdicts (đúng/sai) for one staff count sheet. */
export interface StaffEvaluation {
  /** Same id as the evaluated submission. */
  id: string;
  shopCode: string;
  staffUid: string;
  staffName: string;
  evaluatedBy: string;
  evaluatedAt: number;
  /** yyyy-MM-dd of the counting day the sheet belongs to. */
  dateKey?: string;
  verdicts: Record<string, "correct" | "wrong">;
}

/** One counted product inside a server-side counting draft. */
export interface CountDraftItem {
  code: string;
  name: string;
  unit: string;
  countedQuantity: number;
  outsideCatalog?: boolean;
}

/** A staff counting session mirrored to the server while it is being counted. */
export interface CountDraft {
  id: string;
  staffName: string;
  shopName: string;
  createdAt: number;
  updatedAt: number;
  items: CountDraftItem[];
  /** Quantity sheet left open mid-typing when the page went away. */
  wip?: { code: string; input: string } | null;
}

export interface FinalReview {
  id: string;
  shopCode: string;
  reviewedBy: string;
  reviewedAt: number;
  /** yyyy-MM-dd of the counting day this review confirms (one review per shop per day). */
  dateKey?: string;
  items: { code: string; finalQuantity: number | null }[];
}

/** One product inside a frozen daily stock snapshot. */
export interface StockSnapshotItem {
  /** Total stock quantity across lots. */
  q: number;
  /** Unit price (0 when unknown). */
  p: number;
  n: string;
  u: string;
}

/**
 * One shop-day of frozen stock for count review, stored at
 * hidden_products/stock_snapshots/<shop>/<yyyy-MM-dd>. The sync job
 * overwrites today's node hourly (source "sync"), so it settles as the
 * end-of-day stock; for older days without one, the manager can freeze
 * the current stock instead (source "stamped") so the comparison stops
 * drifting. Sheets always compare against their own counting day.
 */
export interface StockSnapshot {
  shopCode: string;
  dateKey: string;
  savedAt: number;
  source: string;
  stampedAt?: number;
  items: Record<string, StockSnapshotItem>;
}

@Injectable({ providedIn: "root" })
export class StaffCountService {
  private get dbUrl(): string {
    return environment.firebaseDbUrl.replace(/\/+$/, "");
  }

  async getShopCatalogIndex(): Promise<Record<string, ShopCatalogIndexEntry>> {
    const data = await this.readJson<Record<string, ShopCatalogIndexEntry> | null>(
      "shop_catalog_index.json",
    );
    return data || {};
  }

  async getShopCatalog(shopCode: string): Promise<ShopCatalog | null> {
    const data = await this.readJson<{
      shopName?: string;
      updatedAt?: number;
      items?: ShopCatalogItem[];
    } | null>(`shop_catalog/${encodeURIComponent(shopCode)}.json`);
    if (!data) return null;
    return {
      shopName: String(data.shopName || shopCode),
      updatedAt: Number(data.updatedAt || 0),
      items: Array.isArray(data.items) ? data.items : [],
    };
  }

  /** System-wide slim catalog (public read), same shape as shop catalog items. */
  async getGlobalCatalog(): Promise<ShopCatalogItem[]> {
    const data = await this.readJson<{ items?: ShopCatalogItem[] } | null>("product_catalog.json");
    return Array.isArray(data?.items) ? data.items : [];
  }

  /** Frozen stock of one shop-day, or null when that day has no snapshot. */
  async getStockSnapshot(shopCode: string, dateKey: string): Promise<StockSnapshot | null> {
    const data = await this.readJson<StockSnapshot | null>(
      `hidden_products/stock_snapshots/${encodeURIComponent(shopCode)}/${encodeURIComponent(dateKey)}.json`,
    );
    if (!data || typeof data !== "object" || !data.items || typeof data.items !== "object") {
      return null;
    }
    return {
      shopCode: String(data.shopCode || shopCode),
      dateKey: String(data.dateKey || dateKey),
      savedAt: Number(data.savedAt || 0),
      source: String(data.source || "sync"),
      stampedAt: data.stampedAt ? Number(data.stampedAt) : undefined,
      items: data.items,
    };
  }

  /** Writes a manager-stamped snapshot (hidden_products is publicly writable). */
  async saveStockSnapshot(snapshot: StockSnapshot): Promise<void> {
    await this.writeJson(
      `hidden_products/stock_snapshots/${encodeURIComponent(snapshot.shopCode)}/${encodeURIComponent(snapshot.dateKey)}.json`,
      snapshot,
    );
  }

  /**
   * Reads the shop's current stock for the given codes from the synced
   * inventory node, aggregated exactly like the manager catalog (quantity
   * summed across lots, first positive price). Called once when a sheet
   * is completed so the frozen stock travels with the submission; the
   * numbers are never shown to the staffer. Returns null when the read
   * fails — the sheet still submits, just without frozen stock.
   */
  async captureStockForCodes(
    shopCode: string,
    codes: string[],
  ): Promise<Record<string, { q: number; p: number }> | null> {
    try {
      const rows = await this.readJson<unknown>(
        `shops/${encodeURIComponent(shopCode)}/upharma_data/inventory/data.json`,
      );
      if (!Array.isArray(rows) || rows.length === 0) return null;
      const wanted = new Set(codes);
      const captured: Record<string, { q: number; p: number }> = {};
      for (const code of wanted) captured[code] = { q: 0, p: 0 };
      rows.forEach((rawRow, index) => {
        if (!rawRow || typeof rawRow !== "object") return;
        const item = normalizeInventoryRow(rawRow as Record<string, unknown>, index);
        if (!wanted.has(item.productCode)) return;
        const entry = captured[item.productCode];
        entry.q += parseNumericValue(item.quantity);
        const price = parseNumericValue(item.price);
        if (entry.p === 0 && price > 0) entry.p = price;
      });
      return captured;
    } catch {
      return null;
    }
  }

  async submitCount(submission: CountSubmission): Promise<void> {
    await this.writeJson(
      `count_submissions/${encodeURIComponent(submission.shopCode)}/${encodeURIComponent(submission.id)}.json`,
      submission,
    );
  }

  private draftBase(shopCode: string, staffUid: string, sessionId: string): string {
    return `count_drafts/${encodeURIComponent(shopCode)}/${encodeURIComponent(staffUid)}/${encodeURIComponent(sessionId)}`;
  }

  /** Creates/refreshes a draft's header (owner, shop, timestamps). */
  async saveDraftMeta(
    shopCode: string,
    staffUid: string,
    sessionId: string,
    meta: { staffName: string; shopName: string; createdAt: number; updatedAt: number },
  ): Promise<void> {
    await this.writeJson(`${this.draftBase(shopCode, staffUid, sessionId)}/meta.json`, meta);
  }

  /** Mirrors ONE counted product into the server draft (keyed by product code). */
  async saveDraftItem(shopCode: string, staffUid: string, sessionId: string, item: CountDraftItem): Promise<void> {
    await this.writeJson(
      `${this.draftBase(shopCode, staffUid, sessionId)}/items/${encodeURIComponent(item.code)}.json`,
      item,
    );
  }

  /** Removes one product from the server draft (the count was deleted on the device). */
  async deleteDraftItem(shopCode: string, staffUid: string, sessionId: string, code: string): Promise<void> {
    await this.deleteJson(
      `${this.draftBase(shopCode, staffUid, sessionId)}/items/${encodeURIComponent(code)}.json`,
    );
  }

  /** Remembers the quantity sheet left open mid-typing, or clears it with null. */
  async saveDraftWip(
    shopCode: string,
    staffUid: string,
    sessionId: string,
    wip: { code: string; input: string } | null,
  ): Promise<void> {
    if (wip) {
      await this.writeJson(`${this.draftBase(shopCode, staffUid, sessionId)}/wip.json`, wip);
    } else {
      await this.deleteJson(`${this.draftBase(shopCode, staffUid, sessionId)}/wip.json`).catch(() => undefined);
    }
  }

  /** All server drafts of one staffer at one shop, newest activity first. */
  async getDrafts(shopCode: string, staffUid: string): Promise<CountDraft[]> {
    const data = await this.readJson<Record<string, {
      meta?: { staffName?: string; shopName?: string; createdAt?: number; updatedAt?: number };
      items?: Record<string, CountDraftItem>;
      wip?: { code: string; input: string } | null;
    }> | null>(`count_drafts/${encodeURIComponent(shopCode)}/${encodeURIComponent(staffUid)}.json`);
    if (!data) return [];
    return Object.entries(data)
      .map(([id, raw]) => ({
        id,
        staffName: String(raw?.meta?.staffName || ""),
        shopName: String(raw?.meta?.shopName || ""),
        createdAt: Number(raw?.meta?.createdAt || 0),
        updatedAt: Number(raw?.meta?.updatedAt || 0),
        items: Object.values(raw?.items || {}).filter(
          (item) => item && typeof item.code === "string" && typeof item.countedQuantity === "number",
        ),
        wip: raw?.wip && typeof raw.wip.code === "string" ? raw.wip : null,
      }))
      .filter((draft) => draft.items.length > 0 || draft.wip)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Drops a whole draft (sheet completed, or draft too old to restore). */
  async deleteDraft(shopCode: string, staffUid: string, sessionId: string): Promise<void> {
    await this.deleteJson(`${this.draftBase(shopCode, staffUid, sessionId)}.json`);
  }

  async listSubmissions(shopCode: string): Promise<CountSubmission[]> {
    const data = await this.readJson<Record<string, CountSubmission> | null>(
      `count_submissions/${encodeURIComponent(shopCode)}.json`,
    );
    if (!data) return [];
    return Object.values(data)
      .filter((submission) => submission && Array.isArray(submission.items))
      .sort((first, second) => (second.completedAt || 0) - (first.completedAt || 0));
  }

  /** All staff evaluations of a shop, keyed by submission id. */
  async listEvaluations(shopCode: string): Promise<Record<string, StaffEvaluation>> {
    const data = await this.readJson<Record<string, StaffEvaluation> | null>(
      `count_evaluations/${encodeURIComponent(shopCode)}.json`,
    );
    const evaluations = data || {};
    // Firebase drops empty objects: an evaluation saved before any verdict
    // was marked comes back WITHOUT its verdicts field. Normalise here so
    // every reader can index verdicts safely.
    for (const evaluation of Object.values(evaluations)) {
      if (evaluation && typeof evaluation === "object" && !evaluation.verdicts) {
        evaluation.verdicts = {};
      }
    }
    return evaluations;
  }

  /** Manager action: permanently removes one submitted sheet and, best-effort, its evaluation. */
  async deleteSubmission(shopCode: string, submissionId: string): Promise<void> {
    const shop = encodeURIComponent(shopCode);
    const id = encodeURIComponent(submissionId);
    await this.deleteJson(`count_submissions/${shop}/${id}.json`);
    // An evaluation without its sheet has no meaning left; clean it up too,
    // but never fail the whole action if that cleanup hiccups.
    await this.deleteJson(`count_evaluations/${shop}/${id}.json`).catch(() => undefined);
  }

  async saveEvaluation(evaluation: StaffEvaluation): Promise<void> {
    await this.writeJson(
      `count_evaluations/${encodeURIComponent(evaluation.shopCode)}/${encodeURIComponent(evaluation.id)}.json`,
      evaluation,
    );
  }

  /** The saved final review for one shop and review id, or null when none exists yet. */
  async getFinalReview(shopCode: string, reviewId: string): Promise<FinalReview | null> {
    const data = await this.readJson<FinalReview | null>(
      `count_final_reviews/${encodeURIComponent(shopCode)}/${encodeURIComponent(reviewId)}.json`,
    );
    return data && Array.isArray(data.items) ? data : null;
  }

  async saveFinalReview(review: FinalReview): Promise<void> {
    await this.writeJson(
      `count_final_reviews/${encodeURIComponent(review.shopCode)}/${encodeURIComponent(review.id)}.json`,
      review,
    );
  }

  private async deleteJson(path: string): Promise<void> {
    const response = await fetch(`${this.dbUrl}/${path}`, { method: "DELETE" });
    if (!response.ok) {
      throw new Error(`Không xóa được dữ liệu kiểm kê (mã ${response.status}).`);
    }
  }

  private async readJson<T>(path: string): Promise<T> {
    const response = await fetch(`${this.dbUrl}/${path}`);
    if (!response.ok) {
      throw new Error(`Không đọc được dữ liệu kiểm kê (mã ${response.status}).`);
    }
    return (await response.json()) as T;
  }

  private async writeJson(path: string, payload: unknown): Promise<void> {
    const response = await fetch(`${this.dbUrl}/${path}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      throw new Error(`Không gửi được dữ liệu kiểm kê (mã ${response.status}).`);
    }
  }
}
