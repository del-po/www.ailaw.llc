import { Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

// Blog → Comments, Categories, Tags, Writers, Analytics: each is built in
// its own folder next; until then its menu item opens this
@Component({
  selector: 'app-admin-blog-coming-next',
  templateUrl: './coming-next.html',
  styleUrl: './coming-next.scss',
})
export class AdminBlogComingNextPage {
  private readonly section = String(inject(ActivatedRoute).snapshot.data['section'] ?? '');
  protected readonly title = this.section.charAt(0).toUpperCase() + this.section.slice(1);
}
