import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService, Portal } from '../services/auth.service';

// Login and register pages: someone already signed in on this page's portal
// goes to their home (client profile, Workspace or Admin panel). Signed in
// on another portal, the page opens, so they can switch.
export const guestGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  await auth.whenReady();
  const portal: Portal = route.data['portal'] ?? 'client';
  return auth.signedIn() && !auth.needsVerification() && auth.portal() === portal
    ? router.createUrlTree([auth.homeUrl()])
    : true;
};
