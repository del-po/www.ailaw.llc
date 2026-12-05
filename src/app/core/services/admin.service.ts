import { Service, inject } from '@angular/core';
import {
  AssignmentChange,
  AdminCategory,
  AdminNewOrder,
  AdminPost,
  AdminPostRow,
  AdminServiceInput,
  BlogCategoryInput,
  BlogCategoryRow,
  BlogCommentRow,
  BlogTagRow,
  BlogWriter,
  BlogWriterInput,
  BlogWriterRow,
  BlogPostReport,
  CommentMove,
  BlogPostRow,
  PostMove,
  PostStatus,
  PostMoveResult,
  AdminServiceRow,
  AiMistake,
  AiOverview,
  AiTestResult,
  AiUsage,
  AiVersion,
  AuditEntry,
  ContentRecord,
  ContentVersion,
  ConversationDetail,
  ConversationRow,
  Dashboard,
  ErrorEntry,
  Instruction,
  KnowledgeItem,
  ModelSettings,
  OrderChanges,
  OrderWorkspace,
  Period,
  ServiceWorkflow,
  Side,
  StepChange,
  StepOp,
  StorageFolder,
  StoredFile,
  SystemChanges,
  SystemSettings,
  Upload,
  WorkflowStep,
} from '../models/admin';
import {
  DeclarationClient,
  DeclarationMonth,
  DeclarationSettings,
  DeclarationsList,
  DeliveryResult,
  NewDeclarationClient,
} from '../models/declarations';
import { AdminLawyer } from '../models/lawyer';
import { LawyerTask } from '../models/chat';
import { Order } from '../models/order';
import { Profile } from '../models/profile';
import { AuthService } from './auth.service';
import { DOORS, DoorResult } from './doors';

@Service()
export class AdminService {
  private readonly auth = inject(AuthService);

  // ---------- Services ----------

  listServices(): Promise<AdminServiceRow[]> {
    return this.call('services:list');
  }

  createService(data: AdminServiceInput): Promise<AdminServiceRow> {
    return this.call('services:create', { data });
  }

  updateService(id: number, data: Partial<AdminServiceInput>): Promise<AdminServiceRow> {
    return this.call('services:update', { id, data });
  }

  // Sets the status to Inactive; the row stays for past orders
  archiveService(id: number): Promise<unknown> {
    return this.call('services:delete', { id });
  }

  uploadServiceImage(id: number, file: Upload): Promise<AdminServiceRow> {
    return this.call('services:image', { id, file });
  }

  // The steps every new order of a service runs
  getWorkflow(slug: string): Promise<ServiceWorkflow> {
    return this.call('workflow:get', { slug });
  }

  setWorkflow(
    slug: string,
    steps: WorkflowStep[],
    cycle?: '' | 'monthly',
  ): Promise<ServiceWorkflow> {
    return this.call('workflow:set', { slug, steps, cycle });
  }

  // ---------- Categories ----------

  listCategories(): Promise<AdminCategory[]> {
    return this.call('categories:list');
  }

  createCategory(name: string): Promise<AdminCategory> {
    return this.call('categories:create', { data: { Name: name } });
  }

  updateCategory(
    id: number,
    data: Partial<Pick<AdminCategory, 'Name' | 'Status'>>,
  ): Promise<AdminCategory> {
    return this.call('categories:update', { id, data });
  }

  // ---------- Clients ----------

  listClients(): Promise<Profile[]> {
    return this.call('listUsers');
  }

  setClientStatus(userId: string, status: 'active' | 'suspended' | 'deleted'): Promise<Profile> {
    return this.call('setUserStatus', { userId, status });
  }

  // ---------- Lawyers ----------

  listLawyers(): Promise<AdminLawyer[]> {
    return this.call('admin:lawyers');
  }

  // Creates their login and emails them a link to set a password
  // Sends an approved lawyer their lawyer login (a set-your-password link)
  sendLawyerLogin(lawyerId: string): Promise<{ sent: boolean; email: string }> {
    return this.call('admin:lawyerLogin', { lawyerId });
  }

  approveLawyer(lawyerId: string): Promise<AdminLawyer[]> {
    return this.call('admin:approveLawyer', { lawyerId });
  }

  rejectLawyer(lawyerId: string): Promise<AdminLawyer[]> {
    return this.call('admin:rejectLawyer', { lawyerId });
  }

  // ---------- All clients (users, verified, guests) ----------

  allClients(): Promise<Profile[]> {
    return this.call('admin:clients');
  }

  verifyClient(
    clientId: string,
    details: { passport: string; idNumber: string; address: string; phone: string },
  ): Promise<Profile> {
    return this.call('admin:verifyClient', { clientId, ...details });
  }

  unverifyClient(clientId: string): Promise<Profile> {
    return this.call('admin:unverifyClient', { clientId });
  }

  // AI Law's internal notes on a client, never shown to the client
  setClientNotes(clientId: string, notes: string): Promise<Profile> {
    return this.call('admin:setClientNotes', { clientId, notes });
  }

  // Joins a website login (userId) to an existing client without one; the
  // record the sign-up made is merged into it
  linkAccount(clientId: string, userId: string): Promise<Profile> {
    return this.call('admin:linkAccount', { clientId, userId });
  }

  // ---------- Dashboard, audit log, errors ----------

  dashboard(period: Period): Promise<Dashboard> {
    return this.call('admin:dashboard', period);
  }

  // Admin changes, newest first; via: only the panel's or the chat's
  auditLog(
    filters: Period & { query?: string; via?: 'panel' | 'chat'; failed?: boolean; limit?: number },
  ): Promise<AuditEntry[]> {
    return this.call('admin:audit', filters);
  }

  errorLog(filters: Period & { query?: string; limit?: number }): Promise<ErrorEntry[]> {
    return this.call('admin:logs', filters);
  }

  // ---------- Review ----------

  // Order steps waiting for AI Law
  reviewTasks(): Promise<LawyerTask[]> {
    return this.call('admin:tasks');
  }

  // ---------- Orders ----------

  createOrder(order: AdminNewOrder): Promise<Order> {
    return this.call('admin:createOrder', order);
  }

  remakeAgreement(orderId: string): Promise<Order> {
    return this.call('admin:remakeAgreement', { orderId });
  }

  resendEmail(orderId: string): Promise<Order> {
    return this.call('admin:resendEmail', { orderId });
  }

  assignLawyer(orderNumber: string, lawyerId: string, role: 'lead' | 'reviewer'): Promise<unknown> {
    return this.call('admin:assign', { orderNumber, lawyerId, role });
  }

  // ---------- One order's workspace ----------

  orderWorkspace(orderNumber: string): Promise<OrderWorkspace> {
    return this.call('order:get', { orderNumber });
  }

  editOrder(orderNumber: string, changes: OrderChanges): Promise<OrderWorkspace> {
    return this.call('order:edit', { orderNumber, ...changes });
  }

  // Unpaid orders only; the totals follow
  setOrderPrices(
    orderNumber: string,
    items: { orderItemId: string; unitPrice: number; discountAmount: number }[],
  ): Promise<OrderWorkspace> {
    return this.call('order:prices', { orderNumber, items });
  }

  stepAction(
    orderNumber: string,
    stepNo: number,
    op: StepOp,
    change: StepChange = {},
  ): Promise<OrderWorkspace> {
    return this.call('order:step', { orderNumber, stepNo, op, ...change });
  }

  startWorkflow(orderNumber: string): Promise<OrderWorkspace> {
    return this.call('order:startWorkflow', { orderNumber });
  }

  unassignLawyer(orderNumber: string, assignmentId: string): Promise<OrderWorkspace> {
    return this.call('order:unassign', { orderNumber, assignmentId });
  }

  // One lawyer's deadline, priority, fee, and their fee paid; the lawyer is notified
  editAssignment(
    orderNumber: string,
    assignmentId: string,
    change: AssignmentChange,
  ): Promise<OrderWorkspace> {
    return this.call('order:assignment', { orderNumber, assignmentId, ...change });
  }

  // ---------- Documents (all of Storage) ----------

  listFiles(path: string): Promise<StorageFolder> {
    return this.call('files:list', { path });
  }

  searchFiles(query: string, period: Partial<Period> = {}): Promise<StoredFile[]> {
    return this.call('files:search', { query, ...period });
  }

  getFile(path: string): Promise<{ name: string; mimeType: string; data: string }> {
    return this.call('files:get', { path });
  }

  fileVersions(path: string): Promise<StoredFile[]> {
    return this.call('files:versions', { path });
  }

  // replace: an existing file of the same name is kept in "Versions" first
  uploadFile(
    folder: string,
    file: Upload,
    replace = false,
  ): Promise<{ path: string; replaced: boolean }> {
    return this.call('files:upload', { folder, file, replace });
  }

  renameFile(path: string, name: string): Promise<{ path: string }> {
    return this.call('files:rename', { path, name });
  }

  moveFile(path: string, folder: string): Promise<{ path: string }> {
    return this.call('files:move', { path, folder });
  }

  newFolder(folder: string, name: string): Promise<{ path: string }> {
    return this.call('files:newFolder', { folder, name });
  }

  // Moves it to the trash folder
  deleteFile(path: string): Promise<unknown> {
    return this.call('files:delete', { path });
  }

  // ---------- Content (the website's text) ----------

  contentBlocks(): Promise<ContentRecord[]> {
    return this.call('content:list');
  }

  // As the site would show it: Markdown as HTML
  previewContent(
    type: string,
    markdown: string[],
    value: unknown,
  ): Promise<{ value: unknown; html?: string }> {
    return this.call('content:preview', { type, markdown, value });
  }

  saveContentDraft(
    key: string,
    type: string,
    markdown: string[],
    value: unknown,
  ): Promise<ContentRecord> {
    return this.call('content:saveDraft', { key, type, markdown, value });
  }

  publishContent(key: string): Promise<ContentRecord> {
    return this.call('content:publish', { key });
  }

  // The site shows its own text again
  unpublishContent(key: string): Promise<ContentRecord> {
    return this.call('content:unpublish', { key });
  }

  discardContentDraft(key: string): Promise<ContentRecord> {
    return this.call('content:discard', { key });
  }

  contentVersions(key: string): Promise<ContentVersion[]> {
    return this.call('content:versions', { key });
  }

  // An earlier published text becomes the draft
  restoreContent(key: string, versionId: string): Promise<ContentRecord> {
    return this.call('content:restore', { key, versionId });
  }

  // ---------- AI Management ----------

  aiOverview(): Promise<AiOverview> {
    return this.call('ai:get');
  }

  // side '' = the shared settings; an assistant's '' values use the shared ones
  setModel(side: Side | '', values: ModelSettings): Promise<AiOverview> {
    return this.call('ai:setModel', { side, values });
  }

  setInstructions(side: Side, instructions: Instruction[]): Promise<AiOverview> {
    return this.call('ai:setInstructions', { side, instructions });
  }

  setPlugin(pluginId: string, changes: { enabled?: boolean; sides?: Side[] }): Promise<AiOverview> {
    return this.call('ai:setPlugin', { pluginId, ...changes });
  }

  setKnowledge(pluginId: string, items: KnowledgeItem[]): Promise<AiOverview> {
    return this.call('ai:setKnowledge', { pluginId, items });
  }

  // Of an assistant's instructions ({ side }) or a plugin's know-how ({ pluginId })
  aiVersions(of: { side?: Side; pluginId?: string }): Promise<AiVersion[]> {
    return this.call('ai:versions', of);
  }

  restoreVersion(of: { side?: Side; pluginId?: string }, versionId: string): Promise<AiOverview> {
    return this.call('ai:restore', { ...of, versionId });
  }

  // instructions: a draft to try before saving it
  testAi(side: Side, question: string, instructions?: Instruction[]): Promise<AiTestResult> {
    return this.call('ai:test', { side, question, instructions });
  }

  aiUsage(period: Period): Promise<AiUsage> {
    return this.call('ai:usage', period);
  }

  setPrices(prices: AiOverview['prices']): Promise<AiOverview> {
    return this.call('ai:setPrices', { prices });
  }

  aiMistakes(status: '' | 'open' | 'resolved' = ''): Promise<AiMistake[]> {
    return this.call('ai:mistakes', { status });
  }

  flagMistake(conversationId: string, messageId: string, note: string): Promise<{ id: string }> {
    return this.call('ai:flag', { conversationId, messageId, note });
  }

  resolveMistake(id: string, resolution: string): Promise<AiMistake[]> {
    return this.call('ai:resolveMistake', { id, resolution });
  }

  // ---------- Communications ----------

  conversations(filters: {
    side?: Side | '';
    query?: string;
    attention?: boolean;
    from?: string;
    to?: string;
  }): Promise<ConversationRow[]> {
    return this.call('comms:list', filters);
  }

  conversation(conversationId: string): Promise<ConversationDetail> {
    return this.call('comms:get', { conversationId });
  }

  // From the AI Law team, into the client's chat (and by email when asked)
  replyInConversation(
    conversationId: string,
    text: string,
    email: boolean,
  ): Promise<ConversationDetail> {
    return this.call('comms:reply', { conversationId, text, email });
  }

  setAttention(
    conversationId: string,
    needsHuman: boolean,
    note = '',
  ): Promise<ConversationDetail> {
    return this.call('comms:attention', { conversationId, needsHuman, note });
  }

  // ---------- System Settings ----------

  systemSettings(): Promise<SystemSettings> {
    return this.call('system:get');
  }

  saveSystemSettings(changes: SystemChanges): Promise<SystemSettings> {
    return this.call('system:set', changes);
  }

  // ---------- Blog ----------

  listPosts(): Promise<AdminPostRow[]> {
    return this.call('blog:list');
  }

  getPost(slug: string): Promise<AdminPost> {
    return this.call('blog:get', { slug });
  }

  // publishAt: for a scheduled post, "yyyy-MM-ddTHH:mm" in Tbilisi time
  // format 'html': the editor's body; coverPath: a cover it uploaded
  savePost(
    post: Partial<AdminPost> & { tags: string; publishAt?: string; coverPath?: string; removeCover?: boolean },
  ): Promise<{ slug: string; status: PostStatus }> {
    return this.call('blog:save', post);
  }

  uploadCover(slug: string, file: Upload): Promise<AdminPost> {
    return this.call('blog:cover', { slug, file });
  }

  // The body as the site will show it
  previewPost(body: string, format: 'html' | 'markdown' = 'markdown'): Promise<{ html: string }> {
    return this.call('blog:preview', { body, format });
  }

  deletePost(slug: string): Promise<unknown> {
    return this.call('blog:delete', { slug });
  }

  // ---------- Blog → Posts ----------

  // Every post, for the Published, Scheduled, Drafts and Trash tabs
  blogPosts(): Promise<{ posts: BlogPostRow[] }> {
    return this.call('blog:posts:list');
  }

  // One post or many; publishAt ("yyyy-MM-ddTHH:mm", Tbilisi) for 'scheduled'
  movePosts(slugs: string[], to: PostMove, publishAt = ''): Promise<PostMoveResult> {
    return this.call('blog:move', { slugs, to, publishAt });
  }

  pinPost(slug: string, pinned: boolean): Promise<{ slug: string; pinned: boolean }> {
    return this.call('blog:pin', { slug, pinned });
  }

  // Delete for good: posts in Trash only
  purgePosts(slugs: string[]): Promise<PostMoveResult> {
    return this.call('blog:purge', { slugs });
  }

  // ---------- Blog → Categories ----------

  // total: every post outside Trash (the All posts row)
  blogCategories(): Promise<{ categories: BlogCategoryRow[]; total: number }> {
    return this.call('blog:categories:list');
  }

  // Renaming one renames it on its posts (renamed: how many)
  saveCategory(category: BlogCategoryInput): Promise<{ id: string; renamed: number }> {
    return this.call('blog:categories:save', category);
  }

  // Their posts stay, without a category
  deleteCategories(ids: string[]): Promise<PostMoveResult> {
    return this.call('blog:categories:delete', { ids });
  }

  // ids top to bottom
  orderCategories(ids: string[]): Promise<{ ordered: number }> {
    return this.call('blog:categories:order', { ids });
  }

  // ---------- Blog → Tags ----------

  blogTags(): Promise<{ tags: BlogTagRow[] }> {
    return this.call('blog:tags:list');
  }

  // Create (no id) or edit; renaming one renames it on its posts
  saveTag(tag: { id?: string; name: string; urlSlug: string }): Promise<{ id: string; renamed: number }> {
    return this.call('blog:tags:save', tag);
  }

  // Taken off their posts too
  deleteTags(ids: string[]): Promise<PostMoveResult> {
    return this.call('blog:tags:delete', { ids });
  }

  // ---------- Blog → Writers ----------

  blogWriters(): Promise<{ writers: BlogWriterRow[] }> {
    return this.call('blog:writers:list');
  }

  blogWriter(id: string): Promise<BlogWriter> {
    return this.call('blog:writer:get', { id });
  }

  // Renaming a writer renames them on their posts
  saveWriter(writer: BlogWriterInput): Promise<{ id: string; renamed: number }> {
    return this.call('blog:writers:save', writer);
  }

  // moveTo: the writer their posts go to (needed when they have posts)
  removeWriter(id: string, moveTo = ''): Promise<{ removed: string; moved: number }> {
    return this.call('blog:writers:remove', { id, moveTo });
  }

  // ---------- Blog → Comments ----------

  blogComments(): Promise<{ comments: BlogCommentRow[]; approveComments: boolean }> {
    return this.call('blog:comments:list');
  }

  moveComments(ids: string[], to: CommentMove): Promise<PostMoveResult> {
    return this.call('blog:comments:move', { ids, to });
  }

  // Delete for good: comments in Trash only, with their replies
  purgeComments(ids: string[]): Promise<PostMoveResult> {
    return this.call('blog:comments:purge', { ids });
  }

  // Answers on the website as AI Law
  replyToComment(id: string, text: string): Promise<{ id: string }> {
    return this.call('blog:comments:reply', { id, text });
  }

  saveCommentSettings(approveComments: boolean): Promise<{ approveComments: boolean }> {
    return this.call('blog:comments:settings', { approveComments });
  }

  postReport(slug: string): Promise<BlogPostReport> {
    return this.call('blog:report:get', { slug });
  }

  // ---------- 1% declarations ----------
  // A client is named by key: their registration ID, or ID-… code

  // What waits for the reporting month: for the sidebar
  declarationCounts(): Promise<{
    reportingMonth: string;
    notReported: number;
    toFile: number;
    toVerify: number;
  }> {
    return this.call('declarations:counts');
  }

  listDeclarations(year: string): Promise<DeclarationsList> {
    return this.call('declarations:list', { year });
  }

  // income and/or tax for one month; null clears a figure
  setDeclarationMonth(
    key: string,
    month: string,
    figures: { income?: number | null; tax?: number | null },
  ): Promise<DeclarationMonth> {
    return this.call('declarations:setMonth', { key, month, ...figures });
  }

  setDeclarationDebt(key: string, amount: number): Promise<unknown> {
    return this.call('declarations:setDebt', { key, amount });
  }

  setDeclarationContacts(
    key: string,
    contacts: {
      registrationId: string;
      telegramId: string;
      email: string;
      deliveryMethod: 'telegram' | 'email';
    },
  ): Promise<DeclarationClient> {
    return this.call('declarations:setContacts', { key, ...contacts });
  }

  // ended: the client cancelled the service
  setDeclarationStatus(key: string, status: 'active' | 'ended'): Promise<DeclarationClient> {
    return this.call('declarations:setStatus', { key, status });
  }

  // One of the service's lawyers; '' takes the client off any lawyer
  setDeclarationLawyer(key: string, lawyerId: string): Promise<DeclarationClient> {
    return this.call('declarations:setLawyer', { key, lawyerId });
  }

  addDeclarationClient(client: NewDeclarationClient): Promise<DeclarationClient> {
    return this.call('declarations:add', client);
  }

  // Off the list with every month; files: also their declarations folder
  deleteDeclarationClient(key: string, files: boolean): Promise<unknown> {
    return this.call('declarations:delete', { key, files });
  }

  // A self-registered (pending) client gets a client record and folder
  verifyDeclarationClient(key: string): Promise<DeclarationClient> {
    return this.call('declarations:verify', { key });
  }

  // With a file: saved in the client's folder, then sent. Without: the
  // month's file already there is sent again
  deliverDeclaration(key: string, month: string, file?: Upload): Promise<DeliveryResult> {
    return this.call('declarations:deliver', { key, month, file: file ?? null });
  }

  // Reminds the client now to report last month's income
  remindDeclaration(key: string): Promise<{ month: string; sentVia: string }> {
    return this.call('declarations:remind', { key });
  }

  // Called with nothing, it only reads the settings
  declarationSettings(changes: Partial<DeclarationSettings> = {}): Promise<DeclarationSettings> {
    return this.call('declarations:settings', changes);
  }

  // ---------- Helpers ----------

  // Every admin action goes through the admin door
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
