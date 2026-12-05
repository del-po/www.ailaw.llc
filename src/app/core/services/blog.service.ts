import { Service, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, firstValueFrom, map } from 'rxjs';
import { BlogComment, BlogPost, BlogPostSummary } from '../models/blog';
import { AuthService } from './auth.service';
import { DOORS, DoorResult } from './doors';

@Service()
export class BlogService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  getPosts(): Observable<BlogPostSummary[]> {
    return this.http
      .get<DoorResult<BlogPostSummary[]>>(DOORS.client, { params: { action: 'getPosts' } })
      .pipe(map((result) => unwrap(result)));
  }

  // One view of an article, for Analytics; counted once per visit (session)
  countView(slug: string): void {
    const key = 'ailaw.viewed.' + slug;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      return;
    }
    this.http
      .post(DOORS.client, { action: 'blog:view', data: { slug } })
      .subscribe({ error: () => undefined });
  }

  // ---------- Comments ----------

  getComments(slug: string): Observable<BlogComment[]> {
    return this.http
      .get<DoorResult<BlogComment[]>>(DOORS.client, { params: { action: 'blog:comments', slug } })
      .pipe(map((result) => unwrap(result)));
  }

  // A signed-in client writes a comment, or replies to one (parentId)
  addComment(slug: string, text: string, parentId = ''): Promise<BlogComment> {
    return this.send('blog:comment', { slug, text, parentId });
  }

  reportComment(id: string): Promise<{ reported: boolean }> {
    return this.send('blog:comment:report', { id });
  }

  private async send<T>(action: string, data: object): Promise<T> {
    const idToken = await this.auth.idToken();
    return unwrap(await firstValueFrom(this.http.post<DoorResult<T>>(DOORS.client, { action, idToken, data })));
  }

  getPost(slug: string): Observable<BlogPost> {
    return this.http
      .get<DoorResult<BlogPost>>(DOORS.client, { params: { action: 'getPost', slug } })
      .pipe(map((result) => unwrap(result)));
  }
}

// Problems come back as { ok: false, error } with a 200 status: turn them into real errors
function unwrap<T>(result: DoorResult<T>): T {
  if (!result.ok) throw new Error(result.error);
  return result.data;
}
