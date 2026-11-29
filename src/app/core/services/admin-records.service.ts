import { Service, inject } from '@angular/core';
import { Upload } from '../models/admin';
import {
  AdminAccount,
  AnalyticsRange,
  AnalyticsResult,
  AnalyticsTab,
  Field,
  FieldLook,
  FieldValue,
  Permission,
  RecordDetail,
  RecordKind,
  RecordList,
} from '../models/records';
import { AuthService } from './auth.service';
import { DOORS, DoorResult } from './doors';

// The Admin Panel's sections: the editing engine (records:*), Analytics
// and the admins (own profile, and who is an admin). The older panel pages
// keep using AdminService.
@Service()
export class AdminRecordsService {
  private readonly auth = inject(AuthService);

  // ---------- Records ----------

  list(kind: RecordKind, archived = false): Promise<RecordList> {
    return this.call('records:list', { kind, archived });
  }

  get(kind: RecordKind, id: string): Promise<RecordDetail> {
    return this.call('records:get', { kind, id });
  }

  create(kind: RecordKind, values: Record<string, FieldValue>): Promise<RecordDetail> {
    return this.call('records:create', { kind, values });
  }

  update(kind: RecordKind, id: string, values: Record<string, FieldValue>): Promise<RecordDetail> {
    return this.call('records:update', { kind, id, values });
  }

  // Services and articles are deleted; clients, orders and lawyers archived
  remove(kind: RecordKind, id: string): Promise<{ deleted?: boolean; archived?: boolean }> {
    return this.call('records:delete', { kind, id });
  }

  // A service into the archive (off the site); restore brings it back
  archive(kind: 'services', id: string): Promise<{ archived: boolean }> {
    return this.call('records:archive', { kind, id });
  }

  // An order, client or lawyer erased for good (superadmin only)
  purge(kind: 'orders' | 'clients' | 'lawyers', id: string): Promise<{ deleted: boolean }> {
    return this.call('records:purge', { kind, id });
  }

  restore(kind: RecordKind, id: string): Promise<RecordDetail> {
    return this.call('records:restore', { kind, id });
  }

  // ---------- Fields ----------

  setField(kind: RecordKind, key: string, look: FieldLook): Promise<Field[]> {
    return this.call('records:setField', { kind, key, ...look });
  }

  addField(kind: RecordKind, key: string, look: FieldLook): Promise<Field[]> {
    return this.call('records:addField', { kind, key, ...look });
  }

  removeField(kind: RecordKind, key: string): Promise<Field[]> {
    return this.call('records:removeField', { kind, key });
  }

  // ---------- Analytics ----------

  analytics(tab: AnalyticsTab, range: AnalyticsRange): Promise<AnalyticsResult> {
    return this.call('analytics:get', { tab, range });
  }

  // ---------- Admins ----------

  me(): Promise<AdminAccount & { permissionList: Permission[] }> {
    return this.call('admins:me');
  }

  updateMe(
    changes: Partial<Pick<AdminAccount, 'firstName' | 'lastName' | 'displayName' | 'phone'>> & {
      photo?: Upload;
      removePhoto?: boolean;
    },
  ): Promise<AdminAccount & { permissionList: Permission[] }> {
    return this.call('admins:updateMe', changes);
  }

  admins(): Promise<{ admins: AdminAccount[]; permissions: Permission[] }> {
    return this.call('admins:list');
  }

  setAdmin(change: {
    clientId: string;
    role: 'admin' | 'client';
    adminLevel?: 'admin' | 'superadmin';
    permissions?: Record<string, boolean>;
  }): Promise<AdminAccount> {
    return this.call('admins:set', change);
  }

  // By client code or email; an email without an account gets an invite
  addAdmin(key: string): Promise<{ invited: boolean; email?: string; admin?: AdminAccount }> {
    return this.call('admins:add', { key });
  }

  private async call<T>(action: string, data: object = {}): Promise<T> {
    const res = await fetch(DOORS.admin, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, idToken: await this.auth.idToken(), data }),
    });
    const result = (await res.json()) as DoorResult<T>;
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }
}
