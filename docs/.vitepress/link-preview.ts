import type { HeadConfig, TransformContext } from 'vitepress';

export const siteUrl = 'https://aliheym.github.io/typeorm-transactional/';

export function linkPreviewTags({ pageData, title, description }: TransformContext): HeadConfig[] {
  if (pageData.isNotFound) {
    return [];
  }

  const url = siteUrl + pageData.relativePath.replace(/(index)?\.md$/, '');

  return [
    ['link', { rel: 'canonical', href: url }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:url', content: url }],
    ['meta', { property: 'og:title', content: title }],
    ['meta', { property: 'og:description', content: description }],
    ['meta', { property: 'og:image', content: `${siteUrl}preview.png` }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
  ];
}
