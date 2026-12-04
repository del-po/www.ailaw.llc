import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';

// The lawyer's pages outside the profile panel (Assignments in the header):
// the header, the open page in one framed area, and the footer.
//   /assignments                 their services and every assignment
//   /assignments/:id             one assignment
//   /assignments/services/:slug  a service given to them as a whole (e.g.
//                                1% Declarations: their clients as a sheet)
@Component({
  selector: 'app-lawyer-layout',
  imports: [RouterOutlet, Header, Footer, SteppedFrame],
  templateUrl: './lawyer-layout.html',
  styleUrl: '../lawyer-page.scss',
})
export class LawyerLayout {}
