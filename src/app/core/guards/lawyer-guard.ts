import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

// The website's general pages: a lawyer session (/workspace/login) is sent
// to its own Home instead. The Workspace is the lawyer's whole site; only
// the legal pages and sign-in pages stay open to them.
export const notLawyerGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  await auth.whenReady();
  return auth.isStaff() ? inject(Router).createUrlTree(['/workspace']) : true;
};
