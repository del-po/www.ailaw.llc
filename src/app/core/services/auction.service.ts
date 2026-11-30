import { DestroyRef, Service, WritableSignal, inject } from '@angular/core';
import {
  AdminAuction,
  AuctionBoard,
  AuctionRules,
  AuctionRulesView,
  ClientAuction,
  LawyerAuctions,
} from '../models/auction';
import { AuthService } from './auth.service';
import { DOORS, DoorResult } from './doors';

// Order auctions on all three sides (functions/plugins/auctions):
// lawyers bid, admins watch and decide, clients follow their order
@Service()
export class AuctionService {
  private readonly auth = inject(AuthService);

  // ---------- Lawyer ----------

  lawyerList(): Promise<LawyerAuctions> {
    return this.call(DOORS.lawyer, 'auction:list');
  }

  bid(orderNumber: string, values: { hours?: number; price?: number }): Promise<LawyerAuctions> {
    return this.call(DOORS.lawyer, 'auction:bid', { orderNumber, ...values });
  }

  // ---------- Admin ----------

  board(): Promise<AuctionBoard> {
    return this.call(DOORS.admin, 'auction:list');
  }

  get(orderNumber: string): Promise<AdminAuction> {
    return this.call(DOORS.admin, 'auction:get', { orderNumber });
  }

  // Gives the order to this lawyer now, also after it was given
  assign(orderNumber: string, lawyerId: string): Promise<AdminAuction> {
    return this.call(DOORS.admin, 'auction:assign', { orderNumber, lawyerId });
  }

  closeNow(orderNumber: string): Promise<AdminAuction> {
    return this.call(DOORS.admin, 'auction:close', { orderNumber });
  }

  restart(orderNumber: string): Promise<AdminAuction> {
    return this.call(DOORS.admin, 'auction:restart', { orderNumber });
  }

  rules(): Promise<AuctionRulesView> {
    return this.call(DOORS.admin, 'auction:rules:get');
  }

  saveRules(rules: Partial<AuctionRules>): Promise<AuctionRulesView> {
    return this.call(DOORS.admin, 'auction:rules:set', { rules });
  }

  // ---------- Client ----------

  forClient(orderId: string): Promise<ClientAuction | null> {
    return this.call(DOORS.client, 'orders:auction', { orderId });
  }

  private async call<T>(door: string, action: string, data: object = {}): Promise<T> {
    const res = await fetch(door, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, idToken: await this.auth.idToken(), data }),
    });
    const result = (await res.json()) as DoorResult<T>;
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }
}

// Countdowns and live refresh: `now` (a page's own signal) ticks every
// second, and `reload` runs on its own interval while the tab is visible.
// Both stop when the component goes. Call once, inside afterNextRender.
export function startTicker(
  destroy: DestroyRef,
  now: WritableSignal<number>,
  reload: () => void,
  everyMs = 4000,
): void {
  const tick = setInterval(() => now.set(Date.now()), 1000);
  const poll = setInterval(() => {
    if (document.visibilityState === 'visible') reload();
  }, everyMs);
  destroy.onDestroy(() => {
    clearInterval(tick);
    clearInterval(poll);
  });
}
