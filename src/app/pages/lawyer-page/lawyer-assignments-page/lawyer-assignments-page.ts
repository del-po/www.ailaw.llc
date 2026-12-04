import { Component } from '@angular/core';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';

// The lawyer's Assignments page (header menu), outside the profile panel.
// Empty for now: its content comes later.
@Component({
  selector: 'app-lawyer-assignments-page',
  imports: [Header, Footer, SteppedFrame],
  templateUrl: './lawyer-assignments-page.html',
  styleUrl: '../lawyer-page.scss',
})
export class LawyerAssignmentsPage {}
