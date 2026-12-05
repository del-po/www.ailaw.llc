// Shapes returned by the Blog API (Google Apps Script reading the Drive "Published" folder)

export interface BlogPostSummary {
  slug: string;
  title: string;
  author: string;
  date: string; // yyyy-mm-dd
  category: string;
  deck: string;
  image: string;
  featured: boolean;
  tags: string[];
  readTimeMinutes: number;
  searchText: string;
}

export interface BlogPost extends BlogPostSummary {
  content: string; // HTML, already escaped by the API
}

// One comment or reply on a post (blog:comments); replies go one level deep
export interface BlogComment {
  id: string;
  parentId: string; // '' for a comment, its comment's id for a reply
  authorName: string;
  byAdmin: boolean; // AI Law's own answer
  text: string;
  createdAt: string; // ISO
  pending?: boolean; // just written, waiting for approval
}
