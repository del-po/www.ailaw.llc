import { saveDownload } from '../../core/services/save-download';
import {
  Component,
  ElementRef,
  Injector,
  PLATFORM_ID,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DecimalPipe, isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ChatService } from '../../core/services/chat.service';
import { AdminChatService } from '../../core/services/admin-chat.service';
import { LawyerChatService } from '../../core/services/lawyer-chat.service';
import { WorkspaceService } from '../../core/services/workspace.service';
import { AuthService } from '../../core/services/auth.service';
import { ThemeService } from '../../core/services/theme.service';
import { ChatMessage, DeclarationPart, DocumentPart } from '../../core/models/chat';
import { OrderService } from '../../core/services/order.service';
import { ActionCard } from '../../shared/components/action-card/action-card';
import { DeclarationsService } from '../../core/services/declarations.service';
import { authErrorMessage } from '../../core/services/auth-errors';
import { ChatInput, ChatSubmit } from '../../shared/components/chat-input/chat-input';
import { Icon } from '../../shared/kit/icon/icon';
import { Header } from '../../shared/components/header/header';
import { Footer } from '../../shared/components/footer/footer';
import { SteppedFrame } from '../../shared/kit/stepped-frame/stepped-frame';
import { BankTransfer } from '../../shared/components/bank-transfer/bank-transfer';
import { formatMessage } from './format-message';

// How close to the bottom (px) still counts as "reading the latest message"
const STICK_DISTANCE = 80;

@Component({
  selector: 'app-chat-page',
  imports: [RouterLink, DecimalPipe, ChatInput, Icon, Header, Footer, BankTransfer, ActionCard, SteppedFrame],
  templateUrl: './chat-page.html',
  styleUrl: './chat-page.scss',
  host: {
    '(document:keydown.escape)': 'sidebarOpen.set(false)',
  },
})
export class ChatPage {
  private readonly auth = inject(AuthService);
  private readonly injector = inject(Injector);
  private readonly clientChat = inject(ChatService);

  // ---------- Admin Assistant ----------
  // An administrator gets the Admin Assistant here: the same page, through
  // the admin door (admin instructions and tools, Confirm before changes).
  // "Client view" switches back to the website's own chat, to see it as
  // clients do.

  // Admin Assistant only in a session from the admin login
  protected readonly isAdmin = this.auth.isAdmin;
  protected readonly clientView = signal(false);
  // Made only once an admin is signed in, so visitors never call the admin door
  private readonly adminChat = signal<AdminChatService | null>(null);
  protected readonly adminMode = computed(
    () => this.isAdmin() && !this.clientView() && !!this.adminChat(),
  );

  // ---------- AI Legal Assistant ----------
  // A lawyer session (/lawyer/login) gets the lawyer's own chat here,
  // through the lawyer door. For lawyers this page is the Workspace's Chat
  // (/workspace), with the site header (their menu: Assignments, Auction,
  // Chat) and the history sidebar always shown.
  private readonly lawyerChat = signal<LawyerChatService | null>(null);
  protected readonly lawyerMode = computed(() => this.auth.isStaff() && !!this.lawyerChat());
  protected readonly staff = this.auth.isStaff;
  protected readonly workspace = inject(WorkspaceService);

  // The chat this page shows: the admin's, the lawyer's or the website's
  protected get chat(): ChatService {
    return (this.adminMode() && this.adminChat()) || (this.lawyerMode() && this.lawyerChat()) || this.clientChat;
  }

  private readonly theme = inject(ThemeService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly input = viewChild.required(ChatInput);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  protected readonly loggedIn = this.auth.signedIn;

  protected readonly robot = computed(() =>
    this.theme.isDark()
      ? 'images/chat-img/robot-profile-dark.png'
      : 'images/chat-img/robot-profile-light.png',
  );

  // History drawer on smaller screens
  protected readonly sidebarOpen = signal(false);

  // ---------- Conversation ----------

  protected readonly messages = computed(() => this.chat.active()?.messages ?? []);
  // An open conversation (even one still loading) replaces the start screen
  protected readonly chatting = computed(() => !!this.chat.active() || this.messages().length > 0);
  protected readonly hasHistory = computed(() => this.chat.conversations().length > 0);

  // Wide screens: the history panel sits beside the chat panel and their
  // frames interlock; narrower, the history is a slide-in drawer
  private readonly wide = signal(true);
  // Lawyers always have it: their profile link sits at its bottom
  protected readonly showSidebar = computed(() => this.hasHistory() || this.staff());
  protected readonly sideBySide = computed(() => this.showSidebar() && this.wide());

  protected readonly draft = signal('');
  protected readonly editingId = signal<string | null>(null);
  protected readonly copiedId = signal<string | null>(null);

  protected readonly format = formatMessage;

  // ---------- A client's file the chat shows ----------

  private readonly orders = inject(OrderService);
  protected readonly downloading = signal<string | null>(null);

  protected async download(part: DocumentPart): Promise<void> {
    this.downloading.set(part.fileId);
    try {
      const result = await this.orders.document(part.fileId);
      const bytes = Uint8Array.from(atob(result.data), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType }));
      const link = document.createElement('a');
      link.href = url;
      link.download = result.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      // The chat stays as it is; the file is also on the Documents page
    } finally {
      this.downloading.set(null);
    }
  }

  // A file kept in this conversation: attached, or a PDF the chat made
  protected async openFile(path: string, name: string): Promise<void> {
    const conversationId = this.chat.activeId();
    if (!conversationId) return;
    this.downloading.set(path);
    try {
      saveDownload(await this.chat.conversationFile(conversationId, path));
    } catch {
      // Nothing to do: the file stays listed in the chat
    } finally {
      this.downloading.set(null);
    }
  }

  // ---------- 1% declarations cards ----------

  private readonly declarations = inject(DeclarationsService);
  // Per draft: 'saving', 'saved' or an error message
  protected readonly cardState = signal<Record<string, string>>({});

  protected async confirmDeclaration(part: DeclarationPart): Promise<void> {
    this.cardState.update((s) => ({ ...s, [part.draftId]: 'saving' }));
    try {
      await this.declarations.confirm(part.draftId);
      this.cardState.update((s) => ({ ...s, [part.draftId]: 'saved' }));
    } catch (error) {
      const code = (error as Error)?.message;
      this.cardState.update((s) => ({
        ...s,
        [part.draftId]:
          code === 'ALREADY_CONFIRMED'
            ? 'saved'
            : (authErrorMessage(error) ?? 'Something went wrong.'),
      }));
    }
  }

  // Opens the profile form with the card's entries, to correct them
  protected editDeclaration(part: DeclarationPart): void {
    this.router.navigate(['/profile/orders/declarations'], { queryParams: { draft: part.draftId } });
  }

  protected submit({ text, files }: ChatSubmit): void {
    const editing = this.editingId();
    this.editingId.set(null);
    this.stickToBottom = true;

    if (editing) {
      this.chat.edit(editing, text);
    } else {
      this.chat.send(text, files);
    }
  }

  protected newChat(): void {
    this.chat.newChat();
    this.cancelEdit();
    this.sidebarOpen.set(false);
    this.input().focus();
  }

  protected openChat(id: string): void {
    this.chat.open(id);
    this.cancelEdit();
    this.sidebarOpen.set(false);
    this.stickToBottom = true;
  }

  protected removeChat(event: MouseEvent, id: string): void {
    event.stopPropagation();
    this.chat.remove(id);
  }

  protected startEdit(message: ChatMessage): void {
    this.editingId.set(message.id);
    this.draft.set(this.textOf(message));
    this.input().focus();
  }

  protected cancelEdit(): void {
    if (!this.editingId()) return;
    this.editingId.set(null);
    this.draft.set('');
  }

  protected async copy(message: ChatMessage): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.textOf(message));
      this.copiedId.set(message.id);
      setTimeout(() => this.copiedId.set(null), 1500);
    } catch {
      // Clipboard blocked by the browser: nothing to copy to
    }
  }

  protected focusInput(): void {
    this.input().focus();
  }

  private textOf(message: ChatMessage): string {
    return message.parts
      .map((p) => (p.type === 'text' ? p.text : ''))
      .join('')
      .trim();
  }

  // ---------- Scrolling ----------

  // Follows new text only while the reader is at the bottom
  private stickToBottom = true;

  protected onScroll(): void {
    const el = this.scroller()?.nativeElement;
    if (!el) return;
    this.stickToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_DISTANCE;
  }

  constructor() {
    effect(() => {
      if (!this.auth.isStaff() || !this.isBrowser) return;
      untracked(() => {
        if (!this.lawyerChat()) this.lawyerChat.set(this.injector.get(LawyerChatService));
        // Who I am: name, photo, unread notifications; it also activates a
        // newly approved lawyer
        if (!this.workspace.current()) this.workspace.me().catch(() => undefined);
      });
    });

    effect(() => {
      if (!this.isAdmin() || !this.isBrowser) return;
      // Outside the reactive context: the service sets up its own effects
      untracked(() => {
        if (!this.adminChat()) this.adminChat.set(this.injector.get(AdminChatService));
      });
    });

    effect(() => {
      this.messages();
      const el = this.scroller()?.nativeElement;
      if (!this.isBrowser || !el || !this.stickToBottom) return;
      requestAnimationFrame(() => (el.scrollTop = el.scrollHeight));
    });

    afterNextRender(() => {
      const wide = window.matchMedia('(min-width: 1024px)');
      this.wide.set(wide.matches);
      wide.addEventListener('change', (e) => this.wide.set(e.matches));
    });

    // A question sent from the home page arrives as ?q=…
    afterNextRender(() => {
      const question = this.route.snapshot.queryParamMap.get('q');
      if (!question) return;

      this.chat.newChat();
      this.chat.send(question);
      this.router.navigate([], { queryParams: {}, replaceUrl: true });
    });
  }
}
