import { Component, computed, inject } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { rxResource } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../core/services/auth.service';
import { CartService, MAX_QUANTITY } from '../../../core/services/cart.service';
import { CatalogueService } from '../../../core/services/catalogue.service';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { Shape } from '../../../shared/kit/shapes/shape';
import { Icon } from '../../../shared/kit/icon/icon';
import { CartLine, cartTotals, joinLines } from '../cart-lines';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';

@Component({
  selector: 'app-cart-items-page',
  imports: [RouterLink, DecimalPipe, Header, Footer, Shape, Icon, SteppedFrame],
  templateUrl: './cart-items-page.html',
  styleUrl: './cart-items-page.scss',
})
export class CartItemsPage {
  protected readonly cart = inject(CartService);
  private readonly catalogue = inject(CatalogueService);

  protected readonly maxQuantity = MAX_QUANTITY;

  // Names and prices always come fresh from the sheet, never from the saved cart
  protected readonly services = rxResource({ stream: () => this.catalogue.getServices() });

  protected readonly loading = computed(() => !this.cart.loaded() || this.services.isLoading());

  protected readonly lines = computed(() =>
    joinLines(this.cart.items(), this.services.value() ?? []),
  );

  protected readonly available = computed(() => this.lines().filter((line) => line.service));
  protected readonly unavailable = computed(() => this.lines().filter((line) => !line.service));
  protected readonly totals = computed(() => cartTotals(this.lines()));

  // Why checkout must wait: a service needing a sign-in (or verification)
  protected readonly auth = inject(AuthService);
  protected readonly blocked = computed(() => {
    const reasons = this.available().map((l) => this.auth.orderBlock(l.service!.requires));
    return reasons.includes('sign-in') ? 'sign-in' : reasons.includes('verified') ? 'verified' : '';
  });

  protected changeQuantity(line: CartLine, step: number): void {
    this.cart.setQuantity(line.slug, line.quantity + step);
  }

  protected remove(line: CartLine): void {
    this.cart.remove(line.slug);
  }

  protected removeUnavailable(): void {
    this.unavailable().forEach((line) => this.cart.remove(line.slug));
  }
}
