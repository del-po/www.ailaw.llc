import { PLATFORM_ID, Service, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import type { User } from 'firebase/auth';
import { Profile, ProfileUpdate } from '../models/profile';
import { AdminAccount } from '../models/records';
import { Upload } from '../models/admin';
import { DOORS, DoorResult } from './doors';
import { firstVisit } from './first-visit';
import { ProfileApiError, ProfileService } from './profile.service';

type FirebaseSdk = typeof import('./firebase-sdk');

// Which login page the session started from. Each role has its own page:
//   client  /login           clients only
//   lawyer  /lawyer/login lawyers only: the Workspace
//   admin   /admin/login     admins only: the Admin Control Panel
// Lawyers and admins have logins of their own (LAWYER_TENANT, ADMIN_TENANT),
// separate from client logins: one email can have all three, each with its
// own password, and each login opens only its own side.
export type Portal = 'client' | 'lawyer' | 'admin';
const PORTAL_KEY = 'ailaw.portal';
const PORTALS: Portal[] = ['client', 'lawyer', 'admin'];

// The Identity Platform tenants of the admin and lawyer logins
// (functions/core/guard.js)
export const ADMIN_TENANT = 'admins-bv5lq';
export const LAWYER_TENANT = 'lawyers-zsgrv';

// The login pool a login page signs into: clients use the main one
const tenantOf = (portal: Portal): string | null =>
  portal === 'admin' ? ADMIN_TENANT : portal === 'lawyer' ? LAWYER_TENANT : null;

// Firebase signs people in; the Profiles API keeps a client's record.
// Lawyers sign in with their lawyer login, which carries { staff: true,
// lawyerId }; admins with their admin login and admin record (admins:me).
// Neither has a client record. A session is one of the three at a time.
// Firebase runs in the browser only: on the server nobody is signed in.
@Service()
export class AuthService {
  private readonly profiles = inject(ProfileService);

  // Starts downloading straight away, in parallel with the page
  private readonly sdkPromise: Promise<FirebaseSdk> | null = isPlatformBrowser(inject(PLATFORM_ID))
    ? import('./firebase-sdk')
    : null;

  readonly user = signal<User | null>(null);
  readonly profile = signal<Profile | null>(null);

  readonly portal = signal<Portal>(this.storedPortal());

  // The login carries lawyer rights (set when an admin approves the application)
  private readonly staffClaim = signal(false);
  // Lawyer and admin rights count only in a session from their own login page
  readonly isStaff = computed(() => this.staffClaim() && this.portal() === 'lawyer');
  // A lawyer session: the Workspace is their whole site
  readonly lawyerOnly = computed(() => this.isStaff());
  // The signed-in admin's own record (admin logins only)
  readonly admin = signal<AdminAccount | null>(null);
  readonly isAdmin = computed(() => this.portal() === 'admin' && this.admin()?.status === 'active');
  readonly lawyerId = signal<string | null>(null);

  // False until Firebase has said whether someone is signed in
  readonly ready = signal(false);

  readonly signedIn = computed(() => !!this.user());

  // Signed up with email and password (as opposed to Google only)
  readonly hasPassword = computed(
    () => this.user()?.providerData.some((p) => p.providerId === 'password') ?? false,
  );

  // What the visitor may order: 0 no login (guest), 1 signed-in client,
  // 2 verified client
  readonly orderLevel = computed(() =>
    !this.user() ? 0 : this.profile()?.Type === 'verified' ? 2 : 1,
  );

  // Why a service can't be ordered now: 'sign-in', 'verified', or '' (it can)
  orderBlock(requires: 'guest' | 'user' | 'verified'): '' | 'sign-in' | 'verified' {
    const needed = requires === 'guest' ? 0 : requires === 'verified' ? 2 : 1;
    if (this.orderLevel() >= needed) return '';
    return needed === 1 || !this.user() ? 'sign-in' : 'verified';
  }

  // Email/password accounts must confirm their email; Google ones already have
  readonly needsVerification = computed(() => {
    const user = this.user();
    return !!user && !user.emailVerified;
  });

  private readonly readyPromise: Promise<void>;

  constructor() {
    this.readyPromise = new Promise((resolve) => {
      if (!this.sdkPromise) {
        this.ready.set(true);
        resolve();
        return;
      }

      this.sdkPromise.then(({ auth, onAuthStateChanged }) =>
        onAuthStateChanged(auth, async (user) => {
          this.user.set(user);
          if (!user) {
            this.profile.set(null);
            this.admin.set(null);
            this.setPortal('client');
          }
          // An admin login is an admin session, and only that
          if (user?.tenantId === ADMIN_TENANT) {
            this.setPortal('admin');
            await this.loadAdmin().catch(() => undefined);
            this.ready.set(true);
            resolve();
            return;
          }
          // A lawyer login is a lawyer session, and only that
          if (user?.tenantId === LAWYER_TENANT) {
            this.setPortal('lawyer');
            await this.loadStaff().catch(() => undefined);
            this.ready.set(true);
            resolve();
            return;
          }
          // Anything else is a client login
          if (user && this.portal() !== 'client') this.setPortal('client');
          this.staffClaim.set(false);
          this.lawyerId.set(null);
          // A client login: its record is read, or made if the sign-in's sync
          // didn't get to it (in the background, so pages don't wait)
          if (user) {
            this.loadProfile(true)
              .catch(() => this.syncProfile())
              .catch(() => undefined);
          }
          this.ready.set(true);
          resolve();
        }),
      );
    });
  }

  // For guards: wait until the signed-in state is known
  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  async idToken(): Promise<string> {
    const { auth } = await this.sdk();
    if (!auth.currentUser) throw new Error('auth/no-current-user');
    return auth.currentUser.getIdToken();
  }

  // ---------- Sign in / out ----------

  // portal = the login page used; a login without that page's role is
  // signed out again (NOT_A_LAWYER, NOT_AN_ADMIN)
  async signIn(email: string, password: string, portal: Portal = 'client'): Promise<void> {
    const { auth, signInWithEmailAndPassword } = await this.sdk();
    auth.tenantId = tenantOf(portal);
    await signInWithEmailAndPassword(auth, email, password);
    await this.enter(portal);
  }

  async signInWithGoogle(portal: Portal = 'client'): Promise<void> {
    // Admin and lawyer logins are email and password only
    if (portal !== 'client') throw new Error('STAFF_PASSWORD_ONLY');
    const { auth, signInWithPopup, GoogleAuthProvider } = await this.sdk();
    auth.tenantId = null;
    await signInWithPopup(auth, new GoogleAuthProvider());
    await this.enter(portal);
  }

  // Where someone goes right after signing in (lawyers: the home page)
  homeUrl(): string {
    const portal = this.portal();
    return portal === 'lawyer' ? '/' : portal === 'admin' ? '/admin' : '/profile';
  }

  // The login page of the current session
  loginUrl(): string {
    return loginUrlOf(this.portal());
  }

  // Checks the fresh login against the page it came from
  private async enter(portal: Portal): Promise<void> {
    if (portal === 'lawyer') {
      await this.loadStaff(true);
      if (!this.staffClaim()) return this.refuse('NOT_A_LAWYER');
    } else if (portal === 'admin') {
      // The admin login's own record
      const admin = await this.loadAdmin().catch(() => null);
      if (admin?.status !== 'active') return this.refuse('NOT_AN_ADMIN');
    } else {
      await this.syncProfile();
    }
    this.setPortal(portal);
  }

  private async refuse(code: string): Promise<never> {
    await this.signOut();
    throw new Error(code);
  }

  async register(name: string, email: string, password: string): Promise<void> {
    const { auth, createUserWithEmailAndPassword, updateProfile, sendEmailVerification } =
      await this.sdk();
    // Registering makes a client login, never an admin one
    auth.tenantId = null;

    const { user } = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(user, { displayName: name });
    await sendEmailVerification(user, this.linkSettings());

    const [firstName = '', ...rest] = name.split(/\s+/).filter(Boolean);
    await this.syncProfile({ displayName: name, firstName, lastName: rest.join(' ') });
  }

  async signOut(): Promise<void> {
    const { auth, signOut } = await this.sdk();
    await signOut(auth);
    auth.tenantId = null;
    this.admin.set(null);
    this.staffClaim.set(false);
    this.lawyerId.set(null);
    this.profile.set(null);
    this.setPortal('client');
  }

  // ---------- Email verification ----------

  async resendVerification(): Promise<void> {
    const { auth, sendEmailVerification } = await this.sdk();
    if (auth.currentUser) await sendEmailVerification(auth.currentUser, this.linkSettings());
  }

  // Opened from the link in the email
  async applyVerification(code: string): Promise<void> {
    const { auth, applyActionCode } = await this.sdk();
    await applyActionCode(auth, code);
    await this.refreshUser();
  }

  // A new email confirmed (or an unwanted change undone from the old
  // address): Firebase ends the session, so they sign in again with the
  // email now on the account, and that sign-in updates their record
  // tenantId: from the link (?tenantId=…), for an admin or lawyer login
  async applyEmailChange(code: string, tenantId: string | null = null): Promise<void> {
    const { auth, applyActionCode } = await this.sdk();
    auth.tenantId = tenantId;
    await applyActionCode(auth, code);
    await this.signOut();
  }

  // "I've confirmed" button: asks Firebase again whether the email is confirmed
  async refreshUser(): Promise<boolean> {
    const { auth, reload } = await this.sdk();
    const user = auth.currentUser;
    if (!user) return false;

    await reload(user);
    await user.getIdToken(true);
    // reload() updates the same object, so the signal is told it changed
    this.user.set(null);
    this.user.set(user);

    if (user.emailVerified) await this.syncProfile();
    return user.emailVerified;
  }

  // ---------- Password reset ----------

  // portal: the login page the email's "Continue" leads back to
  async sendPasswordReset(email: string, portal: Portal = 'client'): Promise<void> {
    const { auth, sendPasswordResetEmail } = await this.sdk();
    auth.tenantId = tenantOf(portal);
    await sendPasswordResetEmail(auth, email, this.linkSettings(portal));
  }

  // Returns the email the reset link belongs to. tenantId: from the link
  // (?tenantId=…), when it is an admin login's
  async checkResetCode(code: string, tenantId: string | null = null): Promise<string> {
    const { auth, verifyPasswordResetCode } = await this.sdk();
    auth.tenantId = tenantId;
    return verifyPasswordResetCode(auth, code);
  }

  async resetPassword(
    code: string,
    password: string,
    tenantId: string | null = null,
  ): Promise<void> {
    const { auth, confirmPasswordReset } = await this.sdk();
    auth.tenantId = tenantId;
    await confirmPasswordReset(auth, code, password);
  }

  // ---------- Admin ----------

  // The signed-in admin's own record (admins:me)
  async loadAdmin(): Promise<AdminAccount> {
    const res = await fetch(DOORS.admin, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'admins:me', idToken: await this.idToken(), data: {} }),
    });
    const result = (await res.json()) as DoorResult<AdminAccount>;
    if (!result.ok) throw new Error(result.error);
    this.admin.set(result.data);
    return result.data;
  }

  // ---------- Profile ----------

  // The Users row; loaded once per visit, then kept in the profile signal
  async loadProfile(force = false): Promise<Profile> {
    const current = this.profile();
    if (current && !force) return current;

    const profile = await firstValueFrom(this.profiles.get(await this.idToken()));
    this.profile.set(profile);
    return profile;
  }

  async updateProfile(data: ProfileUpdate): Promise<void> {
    const profile = await firstValueFrom(this.profiles.update(await this.idToken(), data));
    this.profile.set(profile);
  }

  // The client's own picture: a new upload, or remove: true (also hides the
  // picture of their Google login)
  async setPhoto(data: { photo?: Upload; remove?: boolean }): Promise<void> {
    const profile = await firstValueFrom(this.profiles.setPhoto(await this.idToken(), data));
    this.profile.set(profile);
  }

  // ---------- Email (email and password accounts) ----------

  // Firebase emails a link to the new address; the email changes only once
  // it is opened (/auth/action → /verify-email), and the next sign-in
  // brings it to the client's (or the admin's) record. Clients and admins
  // alike: the link leads back to their own login page
  // currentPassword: only when Firebase asks for it (a sign-in older than a
  // few minutes: auth/requires-recent-login); without it, none is checked
  async changeEmail(currentPassword: string | null, newEmail: string): Promise<void> {
    const { auth, verifyBeforeUpdateEmail } = await this.sdk();
    if (currentPassword !== null) await this.reauthenticate(currentPassword);
    await verifyBeforeUpdateEmail(auth.currentUser!, newEmail, this.linkSettings(this.portal()));
  }

  // ---------- Password + account (email accounts confirm with their password) ----------

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const { auth, updatePassword } = await this.sdk();
    await this.reauthenticate(currentPassword);
    await updatePassword(auth.currentUser!, newPassword);
  }

  // 1. fresh login  2. Profiles API issues a one-time ticket
  // 3. Firebase account deleted  4. ticket removes the Users row
  async deleteAccount(currentPassword?: string): Promise<void> {
    const { auth, deleteUser } = await this.sdk();
    await this.reauthenticate(currentPassword);

    const user = auth.currentUser!;
    const token = await user.getIdToken(true); // new token carries the fresh login time
    const ticket = await firstValueFrom(this.profiles.prepareDeletion(token));

    await deleteUser(user);

    // The Firebase account is already gone, so retry the cleanup a couple of times
    for (let attempt = 1; ; attempt++) {
      try {
        await firstValueFrom(this.profiles.finalizeDeletion(ticket));
        return;
      } catch (error) {
        if (attempt === 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      }
    }
  }

  // Firebase asks for a recent login before sensitive changes
  private async reauthenticate(password?: string): Promise<void> {
    const sdk = await this.sdk();
    const user = sdk.auth.currentUser;
    if (!user) throw new Error('auth/no-current-user');

    // Checked among the login's own tenant (admins, lawyers), not the clients'
    sdk.auth.tenantId = user.tenantId;

    if (this.hasPassword()) {
      const credential = sdk.EmailAuthProvider.credential(user.email ?? '', password ?? '');
      await sdk.reauthenticateWithCredential(user, credential);
    } else {
      await sdk.reauthenticateWithPopup(user, new sdk.GoogleAuthProvider());
    }
  }

  // ---------- Helpers ----------

  // Lawyer rights and code from the lawyer login itself. force = fresh token,
  // needed right after signing in, when the approval may be newer than it.
  private async loadStaff(force = false): Promise<void> {
    const { auth } = await this.sdk();
    const user = auth.currentUser;
    if (!user || user.tenantId !== LAWYER_TENANT) {
      this.staffClaim.set(false);
      this.lawyerId.set(null);
      return;
    }
    const { claims } = await user.getIdTokenResult(force);
    this.staffClaim.set(claims['staff'] === true);
    this.lawyerId.set(typeof claims['lawyerId'] === 'string' ? claims['lawyerId'] : null);
  }

  // Writes the Clients row. A suspended account is signed out again; any other
  // failure doesn't block the sign-in and is retried at the next one.
  private async syncProfile(data = {}): Promise<void> {
    try {
      // The first visit's source goes along; only a new client record keeps it
      const profile = await firstValueFrom(
        this.profiles.sync(await this.idToken(), { ...data, source: firstVisit() }),
      );
      this.profile.set(profile);
    } catch (error) {
      if (error instanceof ProfileApiError && error.message === 'ACCOUNT_SUSPENDED') {
        await this.signOut();
        throw error;
      }
      console.error('Profile sync failed', error);
    }
  }

  // Where "Continue" in Firebase's emails leads back to (the site's base
  // address, so it also works on the GitHub Pages test copy)
  private linkSettings(portal: Portal = 'client') {
    return { url: new URL(loginUrlOf(portal).slice(1), document.baseURI).href };
  }

  private setPortal(portal: Portal): void {
    this.portal.set(portal);
    try {
      if (this.sdkPromise) localStorage.setItem(PORTAL_KEY, portal);
    } catch {
      // Storage blocked: the portal lasts until the page is reloaded
    }
  }

  private storedPortal(): Portal {
    try {
      const saved = this.sdkPromise ? localStorage.getItem(PORTAL_KEY) : null;
      return PORTALS.includes(saved as Portal) ? (saved as Portal) : 'client';
    } catch {
      return 'client';
    }
  }

  private sdk(): Promise<FirebaseSdk> {
    if (!this.sdkPromise) throw new Error('Firebase Authentication runs in the browser only.');
    return this.sdkPromise;
  }
}

export function loginUrlOf(portal: Portal): string {
  return portal === 'lawyer' ? '/lawyer/login' : portal === 'admin' ? '/admin/login' : '/login';
}
