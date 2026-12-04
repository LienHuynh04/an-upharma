import { Component } from "@angular/core";
import { RouterOutlet } from "@angular/router";
import { AnniversaryModalComponent } from "./anniversary-modal/anniversary-modal.component";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [RouterOutlet, AnniversaryModalComponent],
  template: `<router-outlet /><app-anniversary-modal></app-anniversary-modal>`,
})
export class RootComponent {}
