import { Component } from '@angular/core';
import { Header } from '../../../shared/components/header/header';
import { Footer } from '../../../shared/components/footer/footer';
import { SteppedFrame } from '../../../shared/kit/stepped-frame/stepped-frame';
import { WorkspaceAssignmentsPage } from '../../workspace-page/workspace-assignments-page/workspace-assignments-page';

// The lawyer's Assignments page (header menu), outside the profile panel:
// the services given to them as a whole (cards opening their client sheet)
// and their individual assignments. Each opens in the Workspace.
@Component({
  selector: 'app-lawyer-assignments-page',
  imports: [Header, Footer, SteppedFrame, WorkspaceAssignmentsPage],
  templateUrl: './lawyer-assignments-page.html',
  styleUrl: '../lawyer-page.scss',
})
export class LawyerAssignmentsPage {}
