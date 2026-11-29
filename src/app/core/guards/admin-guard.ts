import { inject } from '@angular/core';
import { CanMatchFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

// Admin pages: signed in on the admin login page (/admin/login), and Role
// "admin" on the client record. The backend checks the role again on every
// request, so this only decides what to show.
export const adminGuard: CanMatchFn = async (_route, segments) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  await auth.whenReady();

  const returnUrl = '/' + segments.map((s) => s.path).join('/');
  const login = router.createUrlTree(['/admin/login'], { queryParams: { returnUrl } });
  if (!auth.signedIn() || auth.portal() !== 'admin') return login;

  try {
    const profile = await auth.loadProfile();
    return profile.Role === 'admin' && profile.Status === 'active' ? true : login;
  } catch {
    return login;
  }
};
