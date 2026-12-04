import { Service, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, map } from 'rxjs';
import { Order, OrderPlaced, OrderRequest, OrderStatus, PaymentStatus } from '../models/order';
import { DocumentDownload, FolderView } from '../models/document';
import { AuthService } from './auth.service';
import { DOORS, DoorResult } from './doors';
import { firstVisit } from './first-visit';
import { guestId } from './guest-id';

@Service()
export class OrderService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  // ---------- Client ----------

  // With where the visitor first came from, for Analytics. A visitor
  // without a login orders as a guest (order.guest: name, email, code)
  place(order: OrderRequest): Promise<OrderPlaced> {
    return this.call('placeOrder', { ...order, referral: firstVisit() });
  }

  // A guest's email gets a 6-digit code to confirm it before ordering
  guestCode(name: string, email: string): Promise<{ sent: boolean; minutes: number }> {
    return this.call('checkout:guestCode', { name, email });
  }

  // The signed-in client's orders, newest first (without their lines)
  list(): Promise<Order[]> {
    return this.call('getOrders');
  }

  get(orderId: string): Promise<Order> {
    return this.call('getOrder', { orderId });
  }

  // 1–5 stars for a completed order
  rate(
    orderId: string,
    rating: number,
    comment = '',
  ): Promise<{ rating: number; comment: string }> {
    return this.call('orders:rate', { orderId, rating, comment });
  }

  // A folder inside the signed-in client's documents ('' = their top folder)
  folder(folderId = ''): Promise<FolderView> {
    return this.call('getFolder', { folderId });
  }

  // One file from those folders; the backend checks it belongs to this client
  document(fileId: string): Promise<DocumentDownload> {
    return this.call('getDocument', { fileId });
  }

  // ---------- Admin ----------

  adminList(): Promise<Order[]> {
    return this.call('adminListOrders', {}, DOORS.admin);
  }

  adminGet(orderId: string): Promise<Order> {
    return this.call('adminGetOrder', { orderId }, DOORS.admin);
  }

  adminUpdate(
    orderId: string,
    changes: { orderStatus?: OrderStatus; paymentStatus?: PaymentStatus },
  ): Promise<Order> {
    return this.call('adminUpdateOrder', { orderId, ...changes }, DOORS.admin);
  }

  // ---------- Helpers ----------

  // Signed in: the login; on the client door without one, the guest id
  private async call<T>(
    action: string,
    data: object = {},
    door: string = DOORS.client,
  ): Promise<T> {
    await this.auth.whenReady();
    const body =
      !this.auth.user() && door === DOORS.client
        ? { action, guestId: guestId(), data }
        : { action, idToken: await this.auth.idToken(), data };
    return firstValueFrom(
      this.http.post<DoorResult<T>>(door, body).pipe(
        map((result) => {
          if (!result.ok) throw new Error(result.error);
          return result.data;
        }),
      ),
    );
  }
}
