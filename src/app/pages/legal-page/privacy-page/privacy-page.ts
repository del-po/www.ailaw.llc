import { Component, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { ContentService } from '../../../core/services/content.service';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';

// Privacy Policy: what personal data AI Law processes, why, and the client's rights
@Component({
  selector: 'app-privacy-page',
  imports: [RouterLink, Header, Footer, SteppedFrame],
  templateUrl: './privacy-page.html',
  styleUrl: './privacy-page.scss',
})
export class PrivacyPage {
  // Published text replaces the page below (Admin Panel → Content)
  protected readonly content = inject(ContentService);

  constructor() {
    inject(Title).setTitle('Privacy Policy | AI Law');
    inject(Meta).updateTag({
      name: 'description',
      content:
        'How AI Law LLC collects, uses and protects personal data, and the rights of clients under Georgian law.',
    });
  }
}
