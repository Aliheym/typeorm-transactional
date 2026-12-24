---
description: The Node.js, TypeORM and TypeScript versions typeorm-transactional needs, and how long each release gets fixes.
---

# Versions and support

## What you need

| | Version |
| --- | --- |
| Node.js | 22.13 or later |
| TypeORM | 0.3.10 or later, including 1.x |
| TypeScript, if you use it | 5.0 or later |
| NestJS, if you use it | 9 to 12 |
| Bun, if you use it | the latest version |

The library has no dependencies of its own, and it doesn't need `reflect-metadata`. TypeORM and NestJS may ask for it themselves.

You can use it with `import` and with `require`.

For what we test, see [Databases](./databases.md#what-we-test) and [Other frameworks](./other-frameworks.md#what-we-test).

## Which version should I use?

| Version | Install | Gets |
| --- | --- | --- |
| 1.0, release candidate | `typeorm-transactional@next` | new features and fixes |
| 0.6, stable | `typeorm-transactional` | fixes only |

1.0 is a new version with a new API. This site is about 1.0. For 0.x, see [its README](https://github.com/Aliheym/typeorm-transactional/tree/0.6.x#readme). When you're ready to switch, [the migration guide](./migration.md) takes you there step by step.

## How long does 0.x get fixes?

For 12 months after 1.0 is stable. That covers critical bugs and security problems. New features go into 1.x only.

## What changes in an update?

From 1.0 on, we follow [semantic versioning](https://semver.org):

- **1.0.x** fixes bugs.
- **1.x** adds features, and your code keeps working.
- **2.0** may change things you rely on.

The [changelog](https://github.com/Aliheym/typeorm-transactional/blob/main/CHANGELOG.md) lists every change.

## Reporting a problem

Please [open an issue](https://github.com/Aliheym/typeorm-transactional/issues) with a small example that shows it. The versions of Node.js, TypeORM and your database help a lot.
