import { Component, PLATFORM_ID, computed, effect, inject, input, signal } from '@angular/core';
import { DatePipe, isPlatformBrowser } from '@angular/common';
import { StorageFolder } from '../../../../../core/models/admin';
import { AdminService } from '../../../../../core/services/admin.service';
import { readUpload } from '../../../../../core/services/read-upload';
import { saveDownload } from '../../../../../core/services/save-download';
import { adminErrorMessage } from '../../admin-links';

// A record's own folder in Storage, live: its subfolders (years, orders)
// and files, with upload, new folder, download, rename and delete (deleted
// files go to the trash folder). It never goes above the folder it was
// given. The files stay where they are, read through the file desk
// (files:*).
@Component({
  selector: 'app-admin-file-browser',
  imports: [DatePipe],
  templateUrl: './admin-file-browser.html',
  styleUrl: './admin-file-browser.scss',
})
export class AdminFileBrowser {
  private readonly admin = inject(AdminService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  // The top folder, e.g. "clients/verified/ID-… - Name"
  readonly root = input.required<string>();

  protected readonly folder = signal<StorageFolder | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);

  // Breadcrumbs from the top folder down
  protected readonly crumbs = computed(() => {
    const here = this.folder()?.path ?? this.root();
    const top = this.root();
    const rest = here.startsWith(top) ? here.slice(top.length).split('/').filter(Boolean) : [];
    const list = [{ name: top.split('/').pop() || top, path: top }];
    rest.forEach((name, i) => list.push({ name, path: [top, ...rest.slice(0, i + 1)].join('/') }));
    return list;
  });

  constructor() {
    effect(() => {
      const root = this.root();
      if (this.isBrowser && root) this.open(root);
    });
  }

  protected async open(path: string): Promise<void> {
    this.error.set(null);
    try {
      this.folder.set(await this.admin.listFiles(path));
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    }
  }

  private here(): string {
    return this.folder()?.path ?? this.root();
  }

  private async run(job: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      await job();
      await this.open(this.here());
    } catch (error) {
      this.error.set(adminErrorMessage(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected upload(input: HTMLInputElement): void {
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    this.run(async () => {
      for (const file of files) await this.admin.uploadFile(this.here(), await readUpload(file));
    });
  }

  protected newFolder(): void {
    const name = prompt('Folder name')?.trim();
    if (name) this.run(() => this.admin.newFolder(this.here(), name));
  }

  protected download(path: string): void {
    this.run(async () => saveDownload(await this.admin.getFile(path)));
  }

  protected rename(path: string, current: string): void {
    const name = prompt('New name', current)?.trim();
    if (name && name !== current) this.run(() => this.admin.renameFile(path, name));
  }

  protected remove(path: string, name: string): void {
    if (confirm(`Move "${name}" to the trash?`)) this.run(() => this.admin.deleteFile(path));
  }

  protected size(bytes: number): string {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }
}
