import { Service, inject, signal } from '@angular/core';
import { Upload } from '../models/admin';
import { ActionState, ChatMessage } from '../models/chat';
import {
  AppNotification,
  Assignment,
  CaseFolder,
  CaseView,
  Earnings,
  LawyerProfile,
  NotificationSetting,
  Performance,
  ServiceCard,
  StaffMe,
} from '../models/lawyer';
import { DeclarationMonth, DeliveryResult, LawyerDeclarations } from '../models/declarations';

export interface ProfileView {
  profile: LawyerProfile;
  earnings: Earnings;
  notifications: NotificationSetting[];
}

export type ProfileChanges = Partial<
  Pick<
    LawyerProfile,
    | 'phone'
    | 'address'
    | 'languages'
    | 'specializations'
    | 'experience'
    | 'education'
    | 'qualifications'
    | 'availability'
    | 'bio'
    | 'iban'
  >
> & {
  photo?: Upload;
  removePhoto?: boolean;
  notifications?: Record<string, Record<string, boolean>>;
};
import { ProgressAction } from '../models/progress';
import { AuthService } from './auth.service';
import { DOORS, DoorResult } from './doors';

// Events streamed by the case chat, one JSON object per line
export type CaseChatEvent =
  | { type: 'start'; conversationId: string; userMessage: ChatMessage }
  | { type: 'text'; text: string }
  | { type: 'done'; reply: ChatMessage }
  | { type: 'error'; error: string };

// Everything the Workspace asks of the lawyer door
@Service()
export class WorkspaceService {
  private readonly auth = inject(AuthService);

  // Shared by the header and the Workspace pages
  readonly current = signal<StaffMe | null>(null);
  readonly unread = signal(0);

  // The signed-in lawyer; the first visit also activates their record
  async me(): Promise<StaffMe> {
    const me = await this.call<StaffMe>('staff:me');
    this.current.set(me);
    this.unread.set(me.unread);
    return me;
  }

  performance(): Promise<Performance> {
    return this.call('staff:performance');
  }

  // ---------- Notifications ----------

  async notifications(): Promise<AppNotification[]> {
    const result = await this.call<{ notifications: AppNotification[]; unread: number }>(
      'notifications:list',
    );
    this.unread.set(result.unread);
    return result.notifications;
  }

  // ids: the ones to mark as read; none = all
  async markRead(ids?: string[]): Promise<AppNotification[]> {
    const result = await this.call<{ notifications: AppNotification[]; unread: number }>(
      'notifications:read',
      { ids },
    );
    this.unread.set(result.unread);
    return result.notifications;
  }

  // Assignments given to this lawyer, newest first
  assignments(): Promise<Assignment[]> {
    return this.call('staff:assignments');
  }

  // Service-based services given to this lawyer as a whole
  services(): Promise<ServiceCard[]> {
    return this.call('staff:services');
  }

  // ---------- 1% declarations: the lawyer's own clients ----------

  declarations(year: string): Promise<LawyerDeclarations> {
    return this.call('staff:declarations', { year });
  }

  // income and/or tax for one month; null clears a figure
  setDeclarationMonth(
    key: string,
    month: string,
    figures: { income?: number | null; tax?: number | null },
  ): Promise<DeclarationMonth> {
    return this.call('staff:declarations:month', { key, month, ...figures });
  }

  // With a file: saved in the client's Declarations folder, then sent to
  // them. Without: the month's declaration is sent again
  deliverDeclaration(key: string, month: string, file?: Upload): Promise<DeliveryResult> {
    return this.call('staff:declarations:deliver', { key, month, file: file ?? null });
  }

  // ---------- One case ----------

  // Details, steps, documents and the chat thread; marks it "in progress"
  openCase(assignmentId: string): Promise<CaseView> {
    return this.call('staff:case', { assignmentId });
  }

  download(
    assignmentId: string,
    path: string,
  ): Promise<{ name: string; mimeType: string; data: string }> {
    return this.call('staff:document', { assignmentId, path });
  }

  // A working file → the lawyer's own folder (never shown to the client)
  upload(assignmentId: string, file: Upload): Promise<CaseFolder[]> {
    return this.call('staff:upload', { assignmentId, file });
  }

  // A step of the order: put on hold, resume, add an update, mark done
  stepAction(assignmentId: string, action: ProgressAction): Promise<CaseView> {
    return this.call('staff:step', { assignmentId, ...action });
  }

  // The result → the client (their Documents page and email); lead lawyer only
  deliver(assignmentId: string, file: Upload, note: string): Promise<CaseView> {
    return this.call('staff:deliver', { assignmentId, file, note });
  }

  // ---------- Profile ----------

  profile(): Promise<ProfileView> {
    return this.call('staff:profile');
  }

  async updateProfile(changes: ProfileChanges): Promise<ProfileView> {
    const view = await this.call<ProfileView>('staff:updateProfile', changes);
    // The header and home page show the photo
    this.current.update((me) => (me ? { ...me, photoUrl: view.profile.photoUrl } : me));
    return view;
  }

  // ---------- Case chat ----------

  // Sends one question about the case; the answer arrives word by word
  async ask(
    assignmentId: string,
    text: string,
    onEvent: (event: CaseChatEvent) => void,
  ): Promise<void> {
    const res = await fetch(DOORS.lawyer, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'chat:send',
        idToken: await this.auth.idToken(),
        data: { assignmentId, text },
      }),
    });
    if (!res.ok || !res.body) throw new Error('SERVER_ERROR');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as CaseChatEvent;
        if (event.type === 'done' || event.type === 'error') finished = true;
        onEvent(event);
      }
      if (done) break;
    }
    // The connection closed before the answer was complete
    if (!finished) throw new Error('SERVER_ERROR');
  }

  // ---------- Proposed actions (cards with Confirm / Cancel) ----------

  confirmAction(actionId: string): Promise<ActionState> {
    return this.call('chat:confirmAction', { actionId });
  }

  cancelAction(actionId: string): Promise<ActionState> {
    return this.call('chat:cancelAction', { actionId });
  }

  actionStatus(actionId: string): Promise<ActionState> {
    return this.call('chat:actionStatus', { actionId });
  }

  private async call<T>(action: string, data: object = {}): Promise<T> {
    const res = await fetch(DOORS.lawyer, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, idToken: await this.auth.idToken(), data }),
    });
    const result = (await res.json()) as DoorResult<T>;
    if (!result.ok) throw new Error(result.error);
    return result.data;
  }
}
