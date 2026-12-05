// ==========================================================
// Core: formatted text from the blog editor (HTML) → safe HTML for the
// website. Only what the editor makes is kept: paragraphs, headings (h2–h4;
// the page owns <h1>), bold, italic, underline, strikethrough, colours,
// highlight, text size, alignment, links, quotes, code, lists, dividers,
// pictures, videos and YouTube / Vimeo players. Scripts, other tags,
// event attributes and other styles are dropped.
// ==========================================================

import sanitizeHtml from 'sanitize-html';

const COLOR = [/^#[0-9a-f]{3,8}$/i, /^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+\s*)?\)$/i];

const OPTIONS = {
  allowedTags: [
    'p', 'br', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'a', 'ul', 'ol', 'li',
    'blockquote', 'pre', 'code', 'hr', 'img', 'figure', 'figcaption', 'video', 'source',
    'iframe', 'div', 'span', 'mark',
  ],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    video: ['src', 'controls', 'poster', 'preload', 'playsinline'],
    source: ['src', 'type'],
    iframe: ['src', 'width', 'height', 'allowfullscreen', 'allow', 'frameborder'],
    div: ['data-youtube-video'],
    ol: ['start'],
    '*': ['style'],
  },
  allowedStyles: {
    '*': {
      color: COLOR,
      'background-color': COLOR,
      'text-align': [/^(left|right|center|justify)$/],
      'font-size': [/^\d{1,2}(\.\d)?(px|pt|em|rem)$/],
    },
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['https', 'http'], video: ['https'], source: ['https'], iframe: ['https'] },
  allowedIframeHostnames: ['www.youtube.com', 'www.youtube-nocookie.com', 'youtube.com', 'player.vimeo.com'],
  transformTags: {
    // Links outside the site open in a new tab
    a: (tag, attribs) => {
      const external = /^https?:\/\//i.test(attribs.href || '');
      return {
        tagName: 'a',
        attribs: external ? { ...attribs, target: '_blank', rel: 'noopener noreferrer' } : { href: attribs.href || '' },
      };
    },
    img: (tag, attribs) => ({ tagName: 'img', attribs: { ...attribs, loading: 'lazy' } }),
    video: (tag, attribs) => ({ tagName: 'video', attribs: { ...attribs, controls: 'controls', preload: 'metadata', playsinline: '' } }),
    h1: 'h2',
  },
  // A player from another site has no address left: drop it
  exclusiveFilter: (frame) => frame.tag === 'iframe' && !frame.attribs.src,
};
// loading="lazy" is added after the attributes are checked
OPTIONS.allowedAttributes.img.push('loading');

export const cleanHtml = (html) => sanitizeHtml(String(html || ''), OPTIONS);

// Plain text: for search, reading time and descriptions
export const textOf = (html) =>
  sanitizeHtml(String(html || '').replace(/<\/(p|h\d|li|blockquote|pre)>/gi, ' $&'), { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
