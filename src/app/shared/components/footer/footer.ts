import { Component, booleanAttribute, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Social } from '../../kit/social/social';
import { QrCard } from '../../kit/qr-card/qr-card';
import { SteppedFrame } from '../../kit/stepped-frame/stepped-frame';
import { ThemeSwitch } from '../theme-switch/theme-switch';

@Component({
  selector: 'app-footer',
  imports: [RouterLink, Social, QrCard, SteppedFrame, ThemeSwitch],
  templateUrl: './footer.html',
  styleUrl: './footer.scss',
})
export class Footer {
  // The stepped frame around the footer
  readonly framed = input(true, { transform: booleanAttribute });

  protected readonly year = new Date().getFullYear();
}
