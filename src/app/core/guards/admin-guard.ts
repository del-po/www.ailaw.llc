import { inject } from '@angular/core';
import { CanMatchFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

// Admin pages: signed in with an admin login (/admin/login) that has an
// active admin record. The backend checks again on every request, so this
// only decides what to show.
export const adminGuard: CanMatchFn = async (_route, segments) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  await auth.whenReady();

  const returnUrl = '/' + segments.map((s) => s.path).join('/');
  const login = router.createUrlTree(['/admin/login'], { queryParams: { returnUrl } });
  if (!auth.signedIn() || auth.portal() !== 'admin') return login;

  try {
    const admin = auth.admin() ?? (await auth.loadAdmin());
    return admin.status === 'active' ? true : login;
  } catch {
    return login;
  }
};
