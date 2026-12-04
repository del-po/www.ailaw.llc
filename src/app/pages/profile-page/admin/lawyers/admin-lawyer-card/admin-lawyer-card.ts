import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FieldValue } from '../../../../../core/models/records';
import { Shape } from '../../../../../shared/kit/shapes/shape';
import { SteppedFrame } from '../../../../../shared/kit/stepped-frame/stepped-frame';

// ==========================================================
// One lawyer as a card (Admin → Lawyers, and on top of a lawyer's page):
// photo, name, contacts, licensed since, whether they can take an order
// now (green light) and their rating. The values are the lawyer's record
// as the records list gives it (plugins/records: openAssignments and
// available are added there for the list).
// ==========================================================

export interface LawyerCardData {
  id: string;
  title: string;
  values: Record<string, FieldValue>;
}

@Component({
  selector: 'app-admin-lawyer-card',
  imports: [RouterLink, Shape, SteppedFrame],
  templateUrl: './admin-lawyer-card.html',
  styleUrl: './admin-lawyer-card.scss',
  host: { '[class.is-wide]': 'wide()' },
})
export class AdminLawyerCard {
  readonly lawyer = input.required<LawyerCardData>();

  // On the lawyer's own page: laid out across, with no Details button
  readonly wide = input(false);

  protected readonly v = computed(() => this.lawyer().values);

  protected text(key: string): string {
    const value = this.v()[key];
    return value === null || value === undefined ? '' : String(value);
  }

  protected readonly photo = computed(() => {
    const url = this.text('photoUrl');
    return /^https?:\/\//.test(url) ? url : '';
  });

  protected readonly initials = computed(() =>
    this.lawyer()
      .title.split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join(''),
  );

  protected readonly available = computed(() => this.v()['available'] === true);

  protected readonly open = computed(() => {
    const n = Number(this.v()['openAssignments']);
    return Number.isFinite(n) ? n : null;
  });

  // Rating out of 5; null until a client has rated them
  protected readonly rating = computed(() => {
    const count = Number(this.v()['ratingCount']) || 0;
    const value = Number(this.v()['rating']);
    return count > 0 && Number.isFinite(value) ? { value: Math.max(0, Math.min(5, value)), count } : null;
  });

  protected readonly segments = [1, 2, 3, 4, 5];

  // How much of one bar segment is filled (0–100)
  protected fill(segment: number): number {
    const r = this.rating();
    if (!r) return 0;
    return Math.round(Math.max(0, Math.min(1, r.value - (segment - 1))) * 100);
  }
}
