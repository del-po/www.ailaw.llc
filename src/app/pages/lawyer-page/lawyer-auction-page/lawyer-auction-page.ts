import { Component } from '@angular/core';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';

// The lawyer's Auction page (header menu), outside the profile panel.
// Empty for now: its content comes later.
@Component({
  selector: 'app-lawyer-auction-page',
  imports: [Header, Footer, SteppedFrame],
  templateUrl: './lawyer-auction-page.html',
  styleUrl: '../lawyer-page.scss',
})
export class LawyerAuctionPage {}
