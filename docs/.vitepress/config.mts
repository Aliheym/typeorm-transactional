import { defineConfig } from 'vitepress';

const repository = 'https://github.com/Aliheym/typeorm-transactional';

export default defineConfig({
  title: 'typeorm-transactional',
  description:
    'Transactions for your existing TypeORM code, with no transaction object to pass around',
  base: '/typeorm-transactional/',
  cleanUrls: true,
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
        ],
      },
    ],
  },
});
