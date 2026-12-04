import { CommonModule } from "@angular/common";
import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";
import { Subscription } from "rxjs";
import { StaffAuthService } from "../staff-auth.service";
import { UpharmaService } from "../upharma.service";

/**
 * Modal chúc mừng kỷ niệm 1 năm. Chỉ hiển thị khi có phiên đăng nhập.
 */

@Component({
  selector: "app-anniversary-modal",
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="anniv-backdrop" *ngIf="visible" (click)="close()">
      <div
        class="anniv-card"
        role="dialog"
        aria-modal="true"
        aria-label="Chúc mừng kỷ niệm 1 năm"
        (click)="$event.stopPropagation()"
      >
        <div class="anniv-rays" aria-hidden="true"></div>
        <div class="anniv-fireworks" #fireworksHost aria-hidden="true"></div>
        <div class="anniv-content">
          <div class="anniv-headline" aria-hidden="true">
            <span class="anniv-line">Happy 1st</span>
            <span class="anniv-line">Anniversary!</span>
          </div>

          <div class="anniv-stage" aria-hidden="true">
            <svg class="anniv-doodle anniv-cassette" viewBox="0 0 120 84">
              <rect x="4" y="6" width="112" height="72" rx="10" fill="#19b6e0" stroke="#0b0b10" stroke-width="3"/>
              <rect x="14" y="14" width="92" height="34" rx="6" fill="#ffe9a8" stroke="#0b0b10" stroke-width="3"/>
              <rect x="14" y="30" width="92" height="8" fill="#ff2f96"/>
              <circle cx="38" cy="31" r="9" fill="#fff" stroke="#0b0b10" stroke-width="3"/>
              <circle cx="82" cy="31" r="9" fill="#fff" stroke="#0b0b10" stroke-width="3"/>
              <circle cx="38" cy="31" r="3" fill="#0b0b10"/>
              <circle cx="82" cy="31" r="3" fill="#0b0b10"/>
              <path d="M28 78 L38 56 H82 L92 78 Z" fill="#ffd23e" stroke="#0b0b10" stroke-width="3"/>
              <circle cx="50" cy="67" r="3" fill="#0b0b10"/>
              <circle cx="70" cy="67" r="3" fill="#0b0b10"/>
            </svg>

            <div class="anniv-one-wrap">
              <span class="anniv-one">1</span><span class="anniv-st">st</span>
              <span class="anniv-spark anniv-spark-1">✦</span>
              <span class="anniv-spark anniv-spark-2">✦</span>
            </div>

            <svg class="anniv-doodle anniv-smiley" viewBox="0 0 100 100">
              <circle cx="50" cy="50" r="44" fill="#ffd23e" stroke="#0b0b10" stroke-width="3"/>
              <path d="M14 40 Q28 32 40 40 L40 52 Q27 58 16 50 Z" fill="#14141c" />
              <path d="M86 40 Q72 32 60 40 L60 52 Q73 58 84 50 Z" fill="#14141c" />
              <rect x="38" y="38" width="24" height="6" rx="3" fill="#14141c"/>
              <path d="M32 66 Q50 80 68 66" fill="none" stroke="#14141c" stroke-width="5" stroke-linecap="round"/>
            </svg>
          </div>


          <p class="anniv-sub">Lêu lêu chị đi chơi nha mấy đứa, <br><span class="anniv-sub-strong">ĐỪNG GỌI CHO CHỊ NHA</span></p>
          <div class="anniv-hearts" aria-hidden="true">
            <svg class="anniv-heart" viewBox="0 0 14 12"><path d="M2 0h4v2h2V0h4v2h2v6H12v2H10v2H8v-2H6V8H4V6H2V4H0V2h2z" fill="#ff5c8a" transform="translate(0,0) scale(0.92)"/><rect x="2" y="2" width="2" height="2" fill="#fff" opacity="0.85"/></svg>
            <svg class="anniv-heart" viewBox="0 0 14 12"><path d="M2 0h4v2h2V0h4v2h2v6H12v2H10v2H8v-2H6V8H4V6H2V4H0V2h2z" fill="#35c4f3" transform="translate(0,0) scale(0.92)"/><rect x="2" y="2" width="2" height="2" fill="#fff" opacity="0.85"/></svg>
          </div>

          <button type="button" class="anniv-close-btn" (click)="close()">OK chị yêu ❤</button>
        </div>

        <svg class="anniv-zig anniv-zig-1" viewBox="0 0 60 16" aria-hidden="true"><polyline points="0,12 10,4 20,12 30,4 40,12 50,4 60,12" fill="none" stroke="#b388ff" stroke-width="4"/></svg>
        <svg class="anniv-zig anniv-zig-2" viewBox="0 0 60 16" aria-hidden="true"><polyline points="0,12 10,4 20,12 30,4 40,12 50,4 60,12" fill="none" stroke="#ffd23e" stroke-width="4"/></svg>
        <span class="anniv-star anniv-star-1" aria-hidden="true">✦</span>
        <span class="anniv-star anniv-star-2" aria-hidden="true">✦</span>
        <span class="anniv-dot anniv-dot-1" aria-hidden="true"></span>
        <span class="anniv-dot anniv-dot-2" aria-hidden="true"></span>
        <span class="anniv-dot anniv-dot-3" aria-hidden="true"></span>
      </div>
    </div>
  `,
  styles: [`
    .anniv-backdrop {
      position: fixed; inset: 0; z-index: 2000;
      background: rgba(5, 5, 12, 0.6);
      backdrop-filter: blur(3px);
      display: flex; align-items: center; justify-content: center;
      padding: 16px;
      animation: anniv-fade 0.25s ease-out;
    }
    .anniv-card {
      position: relative; width: 100%; max-width: 430px;
      background: #0a0a10; border-radius: 26px; overflow: hidden;
      border: 2px solid #1c1c28;
      box-shadow: 0 24px 60px rgba(0,0,0,0.55), 0 0 0 4px rgba(255,47,150,0.25), 0 0 44px rgba(0,200,255,0.25);
      padding: 30px 26px 28px;
      text-align: center;
      animation: anniv-pop 0.45s cubic-bezier(0.2, 1.4, 0.4, 1);
    }
    .anniv-rays {
      position: absolute; left: 50%; top: 57%;
      width: 640px; height: 640px; margin: -320px 0 0 -320px;
      background: repeating-conic-gradient(from 0deg,
        rgba(255,47,150,0.75) 0deg 6deg, transparent 6deg 13deg,
        rgba(0,200,255,0.75) 13deg 19deg, transparent 19deg 26deg,
        rgba(255,210,62,0.8) 26deg 32deg, transparent 32deg 39deg);
      -webkit-mask-image: radial-gradient(circle, #000 0%, transparent 68%);
      mask-image: radial-gradient(circle, #000 0%, transparent 68%);
      animation: anniv-spin 90s linear infinite;
      pointer-events: none;
    }
    .anniv-fireworks { position: absolute; inset: 0; z-index: 2; pointer-events: none; overflow: hidden; }
    .anniv-particle { position: absolute; border-radius: 50%; pointer-events: none; }
    .anniv-flash { position: absolute; border-radius: 50%; pointer-events: none; }
    .anniv-content { position: relative; z-index: 1; }
    .anniv-headline { line-height: 0.98; transform: rotate(-2deg); }
    .anniv-line {
      display: block;
      font-size: clamp(38px, 9vw, 52px);
      font-weight: 900; font-style: italic; letter-spacing: 0.5px;
      background: linear-gradient(180deg, #fff3b0 0%, #ffd23e 38%, #ff9f1c 72%, #ff7518 100%);
      -webkit-background-clip: text; background-clip: text;
      -webkit-text-fill-color: transparent; color: transparent;
      filter: drop-shadow(3px 3px 0 #ff2f96) drop-shadow(-2px -1px 0 rgba(0,200,255,0.9));
    }
    .anniv-stage {
      display: flex; align-items: flex-end; justify-content: space-between;
      margin: 6px 2px 0; min-height: 150px;
    }
    .anniv-doodle { flex: 0 0 auto; filter: drop-shadow(2px 3px 0 rgba(0,0,0,0.45)); }
    .anniv-cassette { width: 92px; transform: rotate(-7deg); margin-bottom: 26px; }
    .anniv-smiley { width: 74px; transform: rotate(6deg); margin-bottom: 30px; }
    .anniv-one-wrap { position: relative; flex: 1 1 auto; }
    .anniv-one {
      font-size: 148px; font-weight: 900; line-height: 0.9;
      background: linear-gradient(180deg, #fff0a6 0%, #ffd23e 45%, #f5a623 80%, #e07b00 100%);
      -webkit-background-clip: text; background-clip: text;
      -webkit-text-fill-color: transparent; color: transparent;
      filter: drop-shadow(4px 5px 0 rgba(255,47,150,0.85)) drop-shadow(0 6px 14px rgba(0,0,0,0.5));
    }
    .anniv-st {
      font-size: 34px; font-weight: 900; font-style: italic; vertical-align: top;
      color: #ffd23e; text-shadow: 2px 2px 0 #ff2f96;
      position: relative; top: 18px; margin-left: 2px;
    }
    .anniv-spark { position: absolute; color: #fff; text-shadow: 0 0 10px #ffe259; animation: anniv-twinkle 1.6s ease-in-out infinite; }
    .anniv-spark-1 { left: 16%; top: 8px; font-size: 20px; }
    .anniv-spark-2 { right: 14%; bottom: 16px; font-size: 15px; animation-delay: 0.7s; }
    .anniv-sub {
      color: #f4f4fa; font-size: 15px; font-weight: 600; margin: 10px 0 4px;
      line-height: 1.5; text-shadow: 0 1px 6px rgba(0,0,0,0.8);
    }
    .anniv-sub-strong {
      display: inline-block; margin-top: 3px; font-size: 17.5px; font-weight: 800;
      color: #ffd23e; letter-spacing: 0.4px;
    }
    .anniv-hearts { display: flex; justify-content: space-between; margin: 2px 8px 0; }
    .anniv-heart { width: 40px; height: 34px; }
    .anniv-close-btn {
      margin-top: 10px; min-width: 190px;
      font-size: 21px; font-weight: 800; color: #06283d;
      background: linear-gradient(180deg, #4be1ff, #12b5e5);
      border: 3px solid #ff2f96; border-radius: 999px;
      padding: 10px 34px; cursor: pointer;
      box-shadow: 0 5px 0 #c2187a, 0 10px 22px rgba(0,0,0,0.45);
      transition: transform 0.08s ease, box-shadow 0.08s ease;
    }
    .anniv-close-btn:active { transform: translateY(4px); box-shadow: 0 1px 0 #c2187a, 0 4px 10px rgba(0,0,0,0.4); }
    .anniv-zig { position: absolute; width: 54px; z-index: 1; }
    .anniv-zig-1 { left: 16px; top: 64px; transform: rotate(-8deg); }
    .anniv-zig-2 { right: 14px; bottom: 108px; transform: rotate(10deg); }
    .anniv-star { position: absolute; z-index: 1; color: #ffe259; text-shadow: 0 0 8px rgba(255,226,89,0.9); animation: anniv-twinkle 2s ease-in-out infinite; }
    .anniv-star-1 { right: 30px; top: 20px; font-size: 18px; }
    .anniv-star-2 { left: 34px; bottom: 96px; font-size: 13px; color: #4be1ff; animation-delay: 0.9s; }
    .anniv-dot { position: absolute; z-index: 1; border-radius: 50%; }
    .anniv-dot-1 { width: 9px; height: 9px; background: #ff2f96; left: 22px; top: 22px; }
    .anniv-dot-2 { width: 7px; height: 7px; background: #4be1ff; right: 58px; top: 96px; }
    .anniv-dot-3 { width: 8px; height: 8px; background: #ffd23e; left: 52px; top: 118px; }
    @keyframes anniv-pop { from { transform: scale(0.88) translateY(14px); opacity: 0; } to { transform: scale(1) translateY(0); opacity: 1; } }
    @keyframes anniv-fade { from { opacity: 0; } to { opacity: 1; } }
    @keyframes anniv-spin { to { transform: rotate(360deg); } }
    @keyframes anniv-twinkle { 0%, 100% { opacity: 0.35; transform: scale(0.85); } 50% { opacity: 1; transform: scale(1.15); } }
  `],
})
export class AnniversaryModalComponent implements OnInit, OnDestroy {
  visible = false;
  private wasAuthenticated = false;
  private routerSubscription?: Subscription;

  constructor(
    private readonly router: Router,
    private readonly staffAuthService: StaffAuthService,
    private readonly upharmaService: UpharmaService,
  ) {}

  ngOnInit(): void {
    this.wasAuthenticated = this.isAuthenticated();
    if (this.wasAuthenticated) this.show();

    this.routerSubscription = this.router.events.subscribe((event) => {
      if (!(event instanceof NavigationEnd)) return;

      const authenticated = this.isAuthenticated();
      if (authenticated && !this.wasAuthenticated) {
        this.show();
      } else if (!authenticated) {
        this.visible = false;
      }
      this.wasAuthenticated = authenticated;
    });
  }

  ngOnDestroy(): void {
    this.routerSubscription?.unsubscribe();
  }

  private isAuthenticated(): boolean {
    return this.upharmaService.isAuthenticated() || this.staffAuthService.hasSession();
  }

  private show(): void {
    this.visible = true;
    window.setTimeout(() => this.launchFireworks(), 80);
  }

  close(): void {
    this.visible = false;
  }

  @HostListener("document:keydown", ["$event"])
  onKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape" && this.visible) this.close();
  }

  @ViewChild("fireworksHost") private fireworksHost?: ElementRef<HTMLDivElement>;

  /** Bắn vài chùm pháo hoa ăn mừng ngay khi modal mở (chạy 1 lần, ~2 giây). */
  private launchFireworks(): void {
    const host = this.fireworksHost?.nativeElement;
    if (!host || !this.visible) return;
    const colors = ["#ff2f96", "#00c8ff", "#ffd23e", "#7cfc00", "#ff7518", "#b388ff"];
    const bursts = [
      { delay: 0, x: 24, y: 30 },
      { delay: 260, x: 74, y: 24 },
      { delay: 520, x: 50, y: 38 },
      { delay: 820, x: 32, y: 20 },
      { delay: 1080, x: 66, y: 34 },
    ];
    for (const burst of bursts) {
      window.setTimeout(() => this.fireworkBurst(host, burst.x, burst.y, colors), burst.delay);
    }
  }

  private fireworkBurst(host: HTMLDivElement, xPct: number, yPct: number, colors: string[]): void {
    if (!this.visible) return;
    const w = host.clientWidth;
    const h = host.clientHeight;
    const ox = (xPct / 100) * w;
    const oy = (yPct / 100) * h;
    const flash = document.createElement("span");
    flash.className = "anniv-flash";
    const flashSize = 10;
    flash.style.cssText = `left:${ox - flashSize / 2}px;top:${oy - flashSize / 2}px;width:${flashSize}px;height:${flashSize}px;background:#fff8d6;box-shadow:0 0 18px 6px rgba(255,226,89,0.85);`;
    host.appendChild(flash);
    flash.animate(
      [
        { transform: "scale(0.4)", opacity: 1 },
        { transform: "scale(2.6)", opacity: 0 },
      ],
      { duration: 320, easing: "ease-out" },
    ).onfinish = () => flash.remove();

    const count = 16;
    for (let i = 0; i < count; i++) {
      const dot = document.createElement("span");
      dot.className = "anniv-particle";
      const size = 4 + Math.random() * 3.5;
      const color = colors[Math.floor(Math.random() * colors.length)];
      dot.style.cssText = `left:${ox - size / 2}px;top:${oy - size / 2}px;width:${size}px;height:${size}px;background:${color};box-shadow:0 0 6px ${color};`;
      host.appendChild(dot);
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.35;
      const dist = 52 + Math.random() * 58;
      const dx = Math.cos(angle) * dist;
      const dy = Math.sin(angle) * dist + 34;
      const anim = dot.animate(
        [
          { transform: "translate(0, 0) scale(1)", opacity: 1 },
          { transform: `translate(${dx * 0.7}px, ${dy * 0.55}px) scale(0.9)`, opacity: 1, offset: 0.55 },
          { transform: `translate(${dx}px, ${dy}px) scale(0.35)`, opacity: 0 },
        ],
        { duration: 780 + Math.random() * 380, easing: "cubic-bezier(0.17, 0.67, 0.35, 1)" },
      );
      anim.onfinish = () => dot.remove();
    }
  }

}
