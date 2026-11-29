import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

// The website's general pages: a lawyer session (/workspace/login) is sent
// to its own Home instead. The Workspace is the lawyer's whole site; only
// the legal pages and sign-in pages stay open to them.
export const notLawyerGuard: CanActivateFn = async () => {
  // inject() works only before the first await
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.whenReady();
  return auth.isStaff() ? router.createUrlTree(['/workspace']) : true;
};
