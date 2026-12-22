import { defineConfig } from 'vitepress';
import llmstxt from 'vitepress-plugin-llms';

const repository = 'https://github.com/Aliheym/typeorm-transactional';

export default defineConfig({
  title: 'typeorm-transactional',
  description:
    'Transactions for your existing TypeORM code, with no transaction object to pass around',
  base: '/typeorm-transactional/',
  cleanUrls: true,
  vite: {
    plugins: [
      llmstxt({
        domain: 'https://aliheym.github.io',
        excludeIndexPage: false,
        injectLLMHint: false,
      }),
    ],
  },
  themeConfig: {
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: repository }],
    editLink: { pattern: `${repository}/edit/next/docs/:path`, text: 'Edit this page on GitHub' },
    sidebar: [
      {
        text: 'Start here',
        items: [
          { text: 'Introduction', link: '/' },
          { text: 'Getting started', link: '/getting-started' },
          { text: 'NestJS', link: '/nestjs' },
          { text: 'Other frameworks', link: '/other-frameworks' },
        ],
      },
      {
        text: 'Guides',
        items: [
          { text: 'Ways to start a transaction', link: '/ways-to-start' },
          { text: 'Propagation', link: '/propagation' },
          { text: 'Isolation and read-only', link: '/isolation' },
          { text: 'Errors and rollback', link: '/errors-and-rollback' },
          { text: 'Hooks', link: '/hooks' },
          { text: 'Retry', link: '/retry' },
          { text: 'Multiple databases', link: '/multiple-databases' },
          { text: 'Streaming', link: '/streaming' },
          { text: 'Testing', link: '/testing' },
          { text: 'Monitoring', link: '/monitoring' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'Moving from 0.x to 1.0', link: '/migration' },
          { text: 'API', link: '/api' },
          { text: 'Error codes', link: '/error-codes' },
          { text: 'Databases and known limits', link: '/databases' },
          { text: 'Versions and support', link: '/versions' },
        ],
      },
    ],
  },
});
